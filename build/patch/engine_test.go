package main

import (
	"bytes"
	"errors"
	"os"
	"path/filepath"
	"testing"
)

func fixture(t *testing.T) (patch, installation, *string) {
	t.Helper()
	p := patch{From: "0.7.15", To: "0.7.16"}
	v := p.From
	i := installation{t.TempDir(), func() (string, error) { return v, nil }, func(s string) error { v = s; return nil }, func() error { return nil }, nil}
	for _, name := range []string{"XileHUD.exe", "NOTICE.txt", asar} {
		f := file{Path: name, Data: []byte("new-" + name)}
		data := []byte("old-" + name)
		f.Old, _ = hash(bytes.NewReader(data))
		f.New, _ = hash(bytes.NewReader(f.Data))
		if name == "XileHUD.exe" {
			f.New = f.Old
			f.Data = nil
		}
		p.Files = append(p.Files, f)
		path := filepath.Join(i.root, name)
		if e := os.MkdirAll(filepath.Dir(path), 0700); e != nil {
			t.Fatal(e)
		}
		if e := writeNew(path, data); e != nil {
			t.Fatal(e)
		}
	}
	return p, i, &v
}
func check(t *testing.T, p patch, i installation, newFiles bool) {
	t.Helper()
	for _, f := range p.Files {
		expected := f.Old
		if newFiles {
			expected = f.New
		}
		if got, e := digest(filepath.Join(i.root, f.Path)); e != nil || got != expected {
			t.Fatal(f.Path, "unexpected contents", e)
		}
	}
}
func TestBadBase(t *testing.T) {
	for _, name := range []string{"version", "XileHUD.exe", asar, "NOTICE.txt"} {
		p, i, v := fixture(t)
		i.stop = func() error { t.Fatal("closed app for incorrect base"); return nil }
		if name == "version" {
			*v = "0.7.17"
		} else if e := os.WriteFile(filepath.Join(i.root, name), []byte("different"), 0600); e != nil {
			t.Fatal(e)
		}
		if _, e := p.apply(i); !errors.Is(e, incompatible) {
			t.Fatal(e)
		}
	}
}
func TestRollback(t *testing.T) {
	p, i, v := fixture(t)
	i.setVersion = func(s string) error {
		*v = s
		if s == p.To {
			check(t, p, i, true)
			return errors.New("registry write failed")
		}
		return nil
	}
	if _, e := p.apply(i); e == nil || *v != p.From {
		t.Fatal("rollback failed", e)
	}
	check(t, p, i, false)
}
func TestCrashRecovery(t *testing.T) {
	p, i, v := fixture(t)
	path := filepath.Join(i.root, ".xilehud-patch-"+p.From+"-"+p.To)
	os.Mkdir(path, 0700)
	writeNew(filepath.Join(path, "pending"), []byte(p.To))
	writeNew(filepath.Join(path, "0.old"), []byte("old-NOTICE.txt"))
	os.WriteFile(filepath.Join(i.root, "NOTICE.txt"), p.Files[1].Data, 0600)
	if ok, e := p.apply(i); e != nil || !ok || *v != p.To {
		t.Fatal(ok, e)
	}
	check(t, p, i, true)
	if present(path) {
		t.Fatal("work directory still present")
	}
}
func TestLocked(t *testing.T) {
	p, i, _ := fixture(t)
	i.stop = func() error { return errors.New("busy") }
	if _, e := p.apply(i); e == nil {
		t.Fatal("busy app ignored")
	}
	check(t, p, i, false)
}
func TestBuild(t *testing.T) {
	base := os.Getenv("PATCH_BASE")
	if base == "" {
		t.Skip("run build.cjs for payload test")
	}
	data, e := os.ReadFile("patch.gz")
	if e != nil {
		t.Fatal(e)
	}
	p, e := unpack(data)
	if e != nil {
		t.Fatal(e)
	}
	data[len(data)-1] ^= 1
	if _, e = unpack(data); e == nil {
		t.Fatal("corruption went unnoticed")
	}
	v := p.From
	stops := 0
	i := installation{t.TempDir(), func() (string, error) { return v, nil }, func(s string) error { v = s; return nil }, func() error { stops++; return nil }, nil}
	if e = os.CopyFS(i.root, os.DirFS(base)); e != nil {
		t.Fatal(e)
	}
	if ok, e := p.apply(i); e != nil || !ok || v != p.To {
		t.Fatal(ok, e)
	}
	if ok, e := p.apply(i); e != nil || ok || stops != 1 {
		t.Fatal("not idempotent", e)
	}
	for _, f := range p.Files {
		h, e := digest(filepath.Join(os.Getenv("PATCH_TARGET"), f.Path))
		if actual, err := digest(filepath.Join(i.root, f.Path)); e != nil || err != nil || h != actual {
			t.Fatal(f.Path)
		}
	}
}

func TestProgress(t *testing.T) {
	p, i, _ := fixture(t)
	last := -1
	var stage string
	i.report = func(s string, n int) {
		if n < last || n >= 100 {
			t.Fatalf("unexpected progress %d -> %d", last, n)
		}
		stage, last = s, n
	}
	i.stop = func() error {
		if stage != "Closing XileHUD" {
			t.Fatal("shutdown not announced")
		}
		return nil
	}
	if ok, err := p.apply(i); !ok || err != nil || stage != "Finishing installation" {
		t.Fatal(ok, err, stage)
	}
	if ok, err := p.apply(installation{i.root, i.version, i.setVersion, i.stop, nil}); ok || err != nil {
		t.Fatal(ok, err)
	}
}
func TestRollbackProgress(t *testing.T) {
	p, i, _ := fixture(t)
	var stage string
	i.report = func(s string, _ int) { stage = s }
	i.setVersion = func(v string) error {
		if v == p.To {
			return errors.New("registry unavailable")
		}
		return nil
	}
	if _, err := p.apply(i); err == nil || stage != "Restoring the previous version" {
		t.Fatal(err, stage)
	}
	check(t, p, i, false)
}

// Simulate power loss after the registry update, including a second interruption
// while rolling back. Never discard the journal when a backup cannot be read.
func TestInterruptedCommit(t *testing.T) {
	for _, scenario := range []string{"committed", "partial rollback", "missing backup"} {
		t.Run(scenario, func(t *testing.T) {
			p, i, v := fixture(t)
			*v = p.To
			dir := filepath.Join(i.root, ".xilehud-patch-"+p.From+"-"+p.To)
			if err := os.Mkdir(dir, 0700); err != nil {
				t.Fatal(err)
			}
			pending := filepath.Join(dir, "pending")
			if err := writeNew(pending, []byte(p.To)); err != nil {
				t.Fatal(err)
			}
			for n, f := range p.Files[1:] {
				if n == 1 && scenario == "partial rollback" {
					continue
				}
				if n != 0 || scenario != "missing backup" {
					if err := writeNew(filepath.Join(dir, []string{"0.old", "1.old"}[n]), []byte("old-"+f.Path)); err != nil {
						t.Fatal(err)
					}
				}
				if err := os.WriteFile(filepath.Join(i.root, f.Path), f.Data, 0600); err != nil {
					t.Fatal(err)
				}
			}
			if scenario == "missing backup" {
				if ok, err := p.apply(i); err == nil || ok || !present(pending) {
					t.Fatal("unrecoverable update reported success or lost its journal")
				}
				if err := writeNew(filepath.Join(dir, "0.old"), []byte("old-NOTICE.txt")); err != nil {
					t.Fatal(err)
				}
			}
			if ok, err := p.apply(i); err != nil || !ok || *v != p.To || present(dir) {
				t.Fatal(ok, err, *v)
			}
			check(t, p, i, true)
		})
	}
}

func TestParseSetupArgs(t *testing.T) {
	cases := []struct {
		args            []string
		dest            string
		updated, silent bool
		ok              bool
	}{
		{[]string{"--setup", `C:\Users\Test\AppData\Local\Programs\XileHUD`}, `C:\Users\Test\AppData\Local\Programs\XileHUD`, false, false, true},
		{[]string{"--setup", `C:\XileHUD`, "--updated"}, `C:\XileHUD`, true, false, true},
		{[]string{"--setup", `C:\XileHUD`, "--updated", "--silent"}, `C:\XileHUD`, true, true, true},
		{[]string{"--silent", "--setup", `C:\XileHUD`}, `C:\XileHUD`, false, true, true},
		{[]string{}, "", false, false, false},
		{[]string{"--updated"}, "", false, false, false},
		{[]string{"--setup"}, "", false, false, false},
		{[]string{"--setup", ""}, "", false, false, false},
		{[]string{"--setup", `C:\A`, "--setup", `C:\B`}, "", false, false, false},
		{[]string{"--setup", `C:\A`, "--unknown"}, "", false, false, false},
	}
	for _, tc := range cases {
		dest, updated, silent, ok := parseSetupArgs(tc.args)
		if dest != tc.dest || updated != tc.updated || silent != tc.silent || ok != tc.ok {
			t.Fatalf("parseSetupArgs(%q) = (%q, %v, %v, %v), want (%q, %v, %v, %v)",
				tc.args, dest, updated, silent, ok, tc.dest, tc.updated, tc.silent, tc.ok)
		}
	}
}
