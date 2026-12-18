package main

import (
	"bytes"
	"compress/gzip"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"os"
	"path/filepath"
	"strings"
)

type file struct {
	Path, Old, New string
	Data           []byte
}
type patch struct {
	From, To, GUID string
	Files          []file
}

// Report completed work without making the transaction depend on the UI.
type progress func(stage string, position int)

func (report progress) show(stage string, position int) {
	if report != nil {
		report(stage, position)
	}
}

type installation struct {
	root       string
	version    func() (string, error)
	setVersion func(string) error
	stop       func() error
	report     progress
}

const asar = "resources/app.asar"

var incompatible = errors.New("installation needs full setup")

func parseSetupArgs(args []string) (dest string, updated, silent, ok bool) {
	for i := 0; i < len(args); i++ {
		switch args[i] {
		case "--setup":
			if i+1 >= len(args) || args[i+1] == "" || dest != "" {
				return "", false, false, false
			}
			i++
			dest = args[i]
		case "--updated":
			updated = true
		case "--silent":
			silent = true
		default:
			return "", false, false, false
		}
	}
	if dest == "" {
		return "", false, false, false
	}
	return dest, updated, silent, true
}

func hash(r io.Reader) (string, error) {
	h := sha256.New()
	_, err := io.Copy(h, r)
	return hex.EncodeToString(h.Sum(nil)), err
}
func digest(path string) (string, error) {
	f, err := os.Open(path)
	if err != nil {
		return "", err
	}
	defer f.Close()
	return hash(f)
}
func unpack(payload []byte) (patch, error) {
	var p patch
	z, err := gzip.NewReader(bytes.NewReader(payload))
	if err != nil {
		return p, err
	}
	defer z.Close()
	data, err := io.ReadAll(z)
	if err != nil {
		return p, err
	}
	if err = json.Unmarshal(data, &p); err != nil {
		return p, err
	}
	if len(p.Files) == 0 || p.Files[len(p.Files)-1].Path != asar || p.From == p.To || p.GUID == "" {
		return p, errors.New("invalid patch metadata")
	}
	for _, f := range p.Files {
		if !filepath.IsLocal(f.Path) || strings.Contains(f.Path, "\\") || filepath.ToSlash(filepath.Clean(f.Path)) != f.Path {
			return p, errors.New("invalid path")
		}
		if f.New != f.Old {
			h, _ := hash(bytes.NewReader(f.Data))
			if h != f.New {
				return p, fmt.Errorf("invalid patch content for %s", f.Path)
			}
		}
	}
	return p, nil
}
func writeNew(path string, data []byte) error {
	out, err := os.OpenFile(path, os.O_CREATE|os.O_EXCL|os.O_WRONLY, 0600)
	if err != nil {
		return err
	}
	if _, err = out.Write(data); err == nil {
		err = out.Sync()
	}
	if closeErr := out.Close(); err == nil {
		err = closeErr
	}
	return err
}
func present(path string) bool { _, err := os.Lstat(path); return !os.IsNotExist(err) }

// The launcher accounts for over half the bytes. Check it alongside the
// smaller files. All reads must finish before staging or closing the app.
func (p patch) verify(i installation, version string, recovering bool) error {
	check := func(f file) error {
		path := filepath.Join(i.root, f.Path)
		for at := path; at != i.root; at = filepath.Dir(at) {
			info, e := os.Lstat(at)
			if e != nil || info.Mode()&os.ModeSymlink != 0 || (at == path && !info.Mode().IsRegular()) || at == filepath.Dir(at) {
				return fmt.Errorf("%w: %s", incompatible, f.Path)
			}
		}
		got, e := digest(path)
		if e != nil || !(got == f.Old && (recovering || version == p.From) || got == f.New && (recovering || version == p.To)) {
			return fmt.Errorf("%w: %s", incompatible, f.Path)
		}
		return nil
	}
	jobs := make(chan file, len(p.Files))
	done := make(chan error, len(p.Files))
	for _, f := range p.Files {
		jobs <- f
	}
	close(jobs)
	for range 2 {
		go func() {
			for f := range jobs {
				done <- check(f)
			}
		}()
	}
	var failed error
	for n := range p.Files {
		if e := <-done; e != nil && failed == nil {
			failed = e
		}
		i.report.show("Checking installed files", 5+50*(n+1)/len(p.Files))
	}
	return failed
}

// Never move the live file out of the way. Each replacement and each restore
// is a same-volume rename over an existing file. Keep originals until commit.
func (p patch) apply(i installation) (changed bool, err error) {
	version, err := i.version()
	if err != nil {
		return false, err
	}
	dir := filepath.Join(i.root, ".xilehud-patch-"+p.From+"-"+p.To)
	pending := filepath.Join(dir, "pending")
	recovering := present(pending)
	if version != p.From && version != p.To {
		return false, incompatible
	}
	if info, err := os.Lstat(dir); err == nil && !info.IsDir() {
		return false, errors.New("unexpected patch directory")
	}
	var edits []file
	i.report.show("Checking installed files", 5)
	if err = p.verify(i, version, recovering); err != nil {
		return false, err
	}
	for _, f := range p.Files {
		if f.Old != f.New {
			edits = append(edits, f)
		}
	}
	if version == p.To && !recovering {
		return false, nil
	}
	old := func(n int) string { return filepath.Join(dir, fmt.Sprintf("%d.old", n)) }
	next := func(n int) string { return filepath.Join(dir, fmt.Sprintf("%d.new", n)) }
	cleanup := func() {
		for n := range edits {
			os.Remove(next(n))
			os.Remove(old(n))
		}
		os.Remove(dir)
	}
	rollback := func() error {
		i.report.show("Restoring the previous version", 0)
		for n := len(edits) - 1; n >= 0; n-- {
			f := edits[n]
			path := filepath.Join(i.root, f.Path)
			if h, e := digest(path); e == nil && h == f.Old {
				continue
			}
			if h, e := digest(old(n)); e != nil || h != f.Old {
				return fmt.Errorf("cannot recover %s", f.Path)
			}
			if e := os.Rename(old(n), path); e != nil {
				return e
			}
		}
		if e := i.setVersion(p.From); e != nil {
			return e
		}
		if e := os.Remove(pending); e != nil {
			return e
		}
		cleanup()
		return nil
	}
	if recovering {
		i.report.show("Closing XileHUD for recovery", 55)
		if err = i.stop(); err != nil {
			return false, err
		}
		if err = rollback(); err != nil {
			return false, err
		}
	}
	if present(dir) {
		// A previous run may have been interrupted before committing any changes.
		cleanup()
	}
	if err = os.Mkdir(dir, 0700); err != nil {
		return false, err
	}
	defer func() {
		if !present(pending) {
			cleanup()
		}
	}()
	i.report.show("Preparing the update", 58)
	for n, f := range edits {
		if err = writeNew(next(n), f.Data); err != nil {
			return false, err
		}
		if h, e := digest(next(n)); e != nil || h != f.New {
			return false, errors.New("staging verification failed")
		}
	}
	if !recovering {
		i.report.show("Closing XileHUD", 65)
		if err = i.stop(); err != nil {
			return false, err
		}
	}
	i.report.show("Backing up changed files", 72)
	for n, f := range edits {
		data, e := os.ReadFile(filepath.Join(i.root, f.Path))
		if e != nil {
			return false, e
		}
		if err = writeNew(old(n), data); err != nil {
			return false, err
		}
		if h, e := digest(old(n)); e != nil || h != f.Old {
			return false, errors.New("installation changed during update")
		}
	}
	if err = writeNew(pending, []byte(p.To)); err != nil {
		return false, err
	}
	defer func() {
		if err != nil {
			if e := rollback(); e != nil {
				err = fmt.Errorf("%v. Recovery is pending. Run the patch again: %w", err, e)
			}
		}
	}()
	for n, f := range edits {
		i.report.show("Installing the update", 80+14*n/len(edits))
		path := filepath.Join(i.root, f.Path)
		if err = os.Rename(next(n), path); err != nil {
			return false, err
		}
		if h, e := digest(path); e != nil || h != f.New {
			return false, fmt.Errorf("could not verify %s", f.Path)
		}
	}
	i.report.show("Finishing installation", 94)
	if err = i.setVersion(p.To); err != nil {
		return false, err
	}
	if err = os.Remove(pending); err != nil {
		return false, err
	}
	return true, nil
}
