// Extract the complete unpacked Windows app directory from an NSIS Setup exe,
// including pre-compressed assets stored outside app-64.7z.
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const zlib = require('node:zlib');
const { execFileSync } = require('node:child_process');
const { extractFile } = require('@electron/asar');
const { path7za } = require('7zip-bin');

const NSIS_SIGNATURE = Buffer.from([
  0xef, 0xbe, 0xad, 0xde,
  0x4e, 0x75, 0x6c, 0x6c, 0x73, 0x6f, 0x66, 0x74, 0x49, 0x6e, 0x73, 0x74,
]);
const EW_EXTRACTFILE = 20;
const FH_FLAGS_NO_CRC = 0x04;

let crcTable;
function computeCrc32(buf) {
  if (typeof zlib.crc32 === 'function') return zlib.crc32(buf) >>> 0;
  if (!crcTable) {
    crcTable = new Uint32Array(256);
    for (let i = 0; i < 256; i++) {
      let c = i;
      for (let k = 0; k < 8; k++) c = (c & 1) ? (0xedb88320 ^ (c >>> 1)) : (c >>> 1);
      crcTable[i] = c >>> 0;
    }
  }
  let crc = 0xffffffff;
  for (let i = 0; i < buf.length; i++) crc = crcTable[(crc ^ buf[i]) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function readNsisString(header, stringsOffset, codeOffset) {
  if (codeOffset <= 0) return '';
  let p = stringsOffset + codeOffset * 2;
  let out = '';
  while (p + 1 < header.length) {
    const ch = header.readUInt16LE(p);
    p += 2;
    if (ch === 0) break;
    if (ch <= 4) {
      if (p + 1 >= header.length) break;
      const arg = header.readUInt16LE(p);
      p += 2;
      out += `<${ch}:${arg.toString(16)}>`;
    } else {
      out += String.fromCharCode(ch);
    }
  }
  return out;
}

function parseNsisInstaller(installerPath) {
  const buf = fs.readFileSync(installerPath);
  assert.equal(buf.toString('ascii', 0, 2), 'MZ', 'Not a Windows PE executable');
  const sigOffset = buf.indexOf(NSIS_SIGNATURE);
  assert(sigOffset >= 4, 'Missing NSIS header signature');
  const start = sigOffset - 4;
  const flags = buf.readUInt32LE(start);
  const headerLen = buf.readUInt32LE(start + 20);
  const archiveLen = buf.readUInt32LE(start + 24);
  assert.equal(start + archiveLen, buf.length, 'NSIS archive length mismatch');

  const hasCrc = (flags & FH_FLAGS_NO_CRC) === 0;
  const dataEnd = hasCrc ? buf.length - 4 : buf.length;
  if (hasCrc) {
    const expectedCrc = buf.readUInt32LE(buf.length - 4);
    const actualCrc = computeCrc32(buf.subarray(512, buf.length - 4));
    assert.equal(actualCrc, expectedCrc, 'NSIS CRC32 verification failed');
  }

  const dataBase = start + 28;
  const firstWord = buf.readUInt32LE(dataBase);
  const firstCompressed = (firstWord & 0x80000000) !== 0;
  const firstLen = firstWord & 0x7fffffff;
  const rawHeader = buf.subarray(dataBase + 4, dataBase + 4 + firstLen);
  const header = firstCompressed ? zlib.inflateRawSync(rawHeader) : rawHeader;
  assert.equal(header.length, headerLen, 'NSIS header size mismatch');

  const blocks = [];
  for (let i = 0; i < 8; i++) {
    blocks.push({ offset: header.readInt32LE(4 + i * 8), num: header.readInt32LE(8 + i * 8) });
  }

  const firstDataPos = dataBase + 4 + firstLen;
  const dataBlocks = new Map();
  let pos = firstDataPos;
  while (pos + 4 <= dataEnd) {
    const rel = pos - firstDataPos;
    const word = buf.readUInt32LE(pos);
    const compressed = (word & 0x80000000) !== 0;
    const length = word & 0x7fffffff;
    assert(pos + 4 + length <= dataEnd, 'Truncated NSIS data block');
    dataBlocks.set(rel, { offset: pos + 4, length, compressed });
    pos += 4 + length;
  }
  assert.equal(pos, dataEnd, 'Unexpected trailing bytes before NSIS CRC');

  const entriesStart = blocks[2].offset;
  const entriesCount = blocks[2].num;
  const stringsOffset = blocks[3].offset;
  const files = new Map();
  for (let i = 0; i < entriesCount; i++) {
    const off = entriesStart + i * 28;
    if (header.readInt32LE(off) !== EW_EXTRACTFILE) continue;
    const nameOffset = header.readInt32LE(off + 8);
    const dataOffset = header.readInt32LE(off + 12);
    const block = dataBlocks.get(dataOffset);
    if (!block) continue;
    const name = readNsisString(header, stringsOffset, nameOffset);
    if (name && !files.has(name)) files.set(name, block);
  }

  const inflate = block => {
    const slice = buf.subarray(block.offset, block.offset + block.length);
    return block.compressed ? zlib.inflateRawSync(slice) : slice;
  };
  return { buf, files, inflate };
}

function findEmbeddedFile(installerPath, baseName) {
  const { files, inflate } = parseNsisInstaller(installerPath);
  const suffix = '\\' + baseName.toLowerCase();
  for (const [name, block] of files) {
    const lower = name.toLowerCase();
    if (lower === baseName.toLowerCase() || lower.endsWith(suffix)) {
      return inflate(block);
    }
  }
  return null;
}

function safeRelativePath(raw) {
  const rel = raw.replace(/\\/g, '/').replace(/^\/+/, '');
  assert(rel.length > 0 && !rel.includes(':') && !rel.split('/').includes('..'), `Unsafe extracted path: ${raw}`);
  return rel;
}

function extractSetup(installerPath, outputDir) {
  const { files, inflate } = parseNsisInstaller(installerPath);
  const varPattern = /^(<3:[0-9a-f]+>)\\(.+)$/i;
  let pluginsVar = null;
  let appArchiveBlock = null;
  const varEntries = [];
  for (const [name, block] of files) {
    const match = varPattern.exec(name);
    if (!match) continue;
    const [, varToken, rel] = match;
    if (rel.toLowerCase() === 'app-64.7z') {
      pluginsVar = varToken;
      appArchiveBlock = block;
    } else {
      varEntries.push({ varToken, rel, block });
    }
  }
  assert(appArchiveBlock && pluginsVar, 'Missing embedded app-64.7z in NSIS installer');

  fs.rmSync(outputDir, { recursive: true, force: true });
  fs.mkdirSync(outputDir, { recursive: true });

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'xilehud-extract-'));
  try {
    const archivePath = path.join(tmpDir, 'app-64.7z');
    fs.writeFileSync(archivePath, inflate(appArchiveBlock));
    execFileSync(path7za, ['x', '-y', `-o${outputDir}`, archivePath], { stdio: 'pipe' });
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }

  const rootResolved = path.resolve(outputDir);
  let preCompressedCount = 0;
  for (const { varToken, rel, block } of varEntries) {
    if (varToken === pluginsVar) continue;
    const normalized = safeRelativePath(rel);
    const destPath = path.resolve(rootResolved, normalized);
    assert(destPath.startsWith(rootResolved + path.sep), `Path escapes output directory: ${rel}`);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, inflate(block));
    preCompressedCount++;
  }

  const asarPath = path.join(outputDir, 'resources', 'app.asar');
  assert(fs.existsSync(path.join(outputDir, 'XileHUD.exe')), 'Extracted setup missing XileHUD.exe');
  assert(fs.existsSync(asarPath), 'Extracted setup missing resources/app.asar');
  const meta = JSON.parse(extractFile(asarPath, 'package.json').toString('utf8'));
  const fileCount = fs.readdirSync(outputDir, { recursive: true }).filter(f =>
    fs.lstatSync(path.join(outputDir, f)).isFile()
  ).length;
  return { version: meta.version, name: meta.name, fileCount, preCompressedCount };
}

module.exports = { parseNsisInstaller, findEmbeddedFile, extractSetup };

if (require.main === module) {
  const [installer, outDir] = process.argv.slice(2);
  if (!installer || !outDir) {
    console.error('Usage: node build/patch/extractSetup.cjs <XileHUD-Setup.exe> <outputDir>');
    process.exit(1);
  }
  const info = extractSetup(path.resolve(installer), path.resolve(outDir));
  console.log(`Extracted XileHUD ${info.version} (${info.fileCount} files, ${info.preCompressedCount} pre-compressed)`);
}
