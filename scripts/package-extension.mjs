import assert from 'node:assert/strict';
import { createHash, createPrivateKey, createPublicKey, sign, verify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

// No browser process or external archiver is needed. ZIP timestamps are fixed.
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const store = args[0] === '--store';
if (store) {
  args.shift();
  assert.equal(args.length, 0, 'Store submissions accept an unsigned ZIP only');
}
let keyPath;
let expectedId;
for (let i = 0; i < args.length; i += 2) {
  assert.ok(args[i + 1], `Missing value for ${args[i]}`);
  if (args[i] === '--key') keyPath = path.resolve(args[i + 1]);
  else if (args[i] === '--expected-id') expectedId = args[i + 1];
  else throw new Error(`Unknown argument: ${args[i]}`);
}
assert.ok(!expectedId || keyPath, '--expected-id requires --key');
const manifest = JSON.parse(readFileSync(path.join(root, 'extension/manifest.json')));
const pkg = JSON.parse(readFileSync(path.join(root, 'package.json')));
assert.equal(pkg.version, manifest.version);
const sha256 = bytes => createHash('sha256').update(bytes).digest();
const u16 = value => { const b = Buffer.alloc(2); b.writeUInt16LE(value); return b; };
const u32 = value => { const b = Buffer.alloc(4); b.writeUInt32LE(value); return b; };
const crcTable = Array.from({ length: 256 }, (_, value) => {
  for (let i = 0; i < 8; i++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value >>> 0;
});
function crc32(bytes) {
  let crc = 0xffffffff;
  for (const byte of bytes) crc = crcTable[(crc ^ byte) & 255] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}
const files = [];
function collect(directory, prefix = '') {
  for (const entry of readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
    const name = prefix + entry.name;
    assert.ok(!entry.isSymbolicLink(), `Symlink must not be packaged: ${name}`);
    assert.ok(!entry.name.startsWith('.') && !/\.(pem|key|crx|zip)$/i.test(entry.name), `Unexpected package file: ${name}`);
    if (entry.isDirectory()) collect(path.join(directory, entry.name), name + '/');
    else files.push({ name, bytes: readFileSync(path.join(directory, entry.name)) });
  }
}
collect(path.join(root, 'extension'));
for (const required of ['manifest.json', 'LICENSE', 'NOTICE']) assert.ok(files.some(file => file.name === required), `Missing ${required}`);
// Localize listing metadata only. Both builds use the original Chinese UI.
let displayName = manifest.name;
if (store) {
  displayName = 'Message Navigator · 对话导航';
  const descriptions = {
    zh_CN: '为 ChatGPT 网页长对话提供可搜索的目录、星标与高亮收藏。跳回原句，返回阅读位置，分别调整正文和输入框宽度。',
    en: 'Search long ChatGPT conversations, revisit highlights and adjust reading width. Controls are in Simplified Chinese.'
  };
  assert.ok(!manifest.default_locale && !files.some(f => f.name.startsWith('_locales/')), 'Review existing locales before adding store metadata');
  manifest.default_locale = 'zh_CN';
  manifest.name = '__MSG_extensionName__';
  manifest.description = '__MSG_extensionDescription__';
  manifest.action.default_title = '__MSG_extensionName__';
  manifest.homepage_url = 'https://github.com/leisair/chatgpt-message-nav';
  const serialize = obj => Buffer.from(JSON.stringify(obj, null, 2) + '\n');
  files.find(f => f.name === 'manifest.json').bytes = serialize(manifest);
  for (const [locale, description] of Object.entries(descriptions)) {
    assert.ok(displayName.length <= 75 && description.length <= 132);
    files.push({ name: `_locales/${locale}/messages.json`, bytes: serialize({
      extensionName: { message: displayName }, extensionDescription: { message: description }
    }) });
  }
}
const locals = [];
const central = [];
let offset = 0;
const date = ((2026 - 1980) << 9) | (1 << 5) | 1;
for (const file of files) {
  const name = Buffer.from(file.name);
  const compressed = deflateRawSync(file.bytes, { level: 9 });
  const crc = crc32(file.bytes);
  const local = Buffer.concat([u32(0x04034b50), u16(20), u16(0x800), u16(8), u16(0), u16(date),
    u32(crc), u32(compressed.length), u32(file.bytes.length), u16(name.length), u16(0), name, compressed]);
  central.push(Buffer.concat([u32(0x02014b50), u16(20), u16(20), u16(0x800), u16(8), u16(0), u16(date),
    u32(crc), u32(compressed.length), u32(file.bytes.length), u16(name.length), u16(0), u16(0),
    u16(0), u16(0), u32(0), u32(offset), name]));
  locals.push(local);
  offset += local.length;
}
const directory = Buffer.concat(central);
const zip = Buffer.concat([...locals, directory, u32(0x06054b50), u16(0), u16(0),
  u16(files.length), u16(files.length), u32(directory.length), u32(offset), u16(0)]);

// CRX3 layout and signed-data context:
// https://chromium.googlesource.com/chromium/src/+/refs/heads/main/components/crx_file/crx3.proto
function varint(value) {
  const bytes = [];
  do { bytes.push((value % 128) | (value >= 128 ? 128 : 0)); value = Math.floor(value / 128); } while (value);
  return Buffer.from(bytes);
}
const field = (number, bytes) => Buffer.concat([varint(number * 8 + 2), varint(bytes.length), bytes]);
function fields(buffer) {
  const result = new Map();
  let position = 0;
  const read = () => {
    let value = 0, multiplier = 1;
    for (let count = 0; count < 5; count++) {
      assert.ok(position < buffer.length, 'Truncated protobuf');
      const byte = buffer[position++];
      value += (byte & 127) * multiplier;
      if (!(byte & 128)) return value;
      multiplier *= 128;
    }
    throw new Error('Invalid protobuf varint');
  };
  while (position < buffer.length) {
    const tag = read();
    assert.equal(tag % 8, 2);
    const size = read();
    assert.ok(position + size <= buffer.length);
    result.set(Math.floor(tag / 8), buffer.subarray(position, position + size));
    position += size;
  }
  return result;
}
const extensionId = id => [...id.toString('hex')].map(char => String.fromCharCode(97 + parseInt(char, 16))).join('');
const context = Buffer.from('CRX3 SignedData\0');
let crx;
let id;
if (keyPath) {
  const key = createPrivateKey(readFileSync(keyPath));
  assert.equal(key.asymmetricKeyType, 'rsa', 'CRX signing requires an RSA key');
  const publicKey = createPublicKey(key).export({ type: 'spki', format: 'der' });
  const signedHeader = field(1, sha256(publicKey).subarray(0, 16));
  const payload = Buffer.concat([context, u32(signedHeader.length), signedHeader, zip]);
  const proof = Buffer.concat([field(1, publicKey), field(2, sign('RSA-SHA256', payload, key))]);
  const header = Buffer.concat([field(2, proof), field(10000, signedHeader)]);
  crx = Buffer.concat([Buffer.from('Cr24'), u32(3), u32(header.length), header, zip]);

  // Verify the serialized artifact rather than just the pre-serialization inputs.
  assert.equal(crx.readUInt32LE(4), 3);
  const end = 12 + crx.readUInt32LE(8);
  const decoded = fields(crx.subarray(12, end));
  const decodedProof = fields(decoded.get(2));
  const decodedId = fields(decoded.get(10000)).get(1);
  assert.ok(sha256(decodedProof.get(1)).subarray(0, 16).equals(decodedId));
  assert.ok(crx.subarray(end).equals(zip));
  assert.ok(verify('RSA-SHA256', Buffer.concat([context, u32(decoded.get(10000).length), decoded.get(10000), crx.subarray(end)]),
    createPublicKey({ key: decodedProof.get(1), format: 'der', type: 'spki' }), decodedProof.get(2)));
  id = extensionId(decodedId);
  if (expectedId) assert.equal(id, expectedId, 'Signing identity changed');
}
const output = path.join(root, 'dist');
mkdirSync(output, { recursive: true });
const base = store ? `message-navigator-store-${manifest.version}` : `${pkg.name}-${manifest.version}`;
const zipName = `${base}.zip`;
writeFileSync(path.join(output, zipName), zip);
if (crx) writeFileSync(path.join(output, `${base}.crx`), crx);
const report = {
  name: displayName, version: manifest.version,
  sourceCommit: execFileSync('git', ['rev-parse', 'HEAD'], { cwd: root, encoding: 'utf8' }).trim(),
  sourceDirty: !!execFileSync('git', ['status', '--porcelain'], { cwd: root, encoding: 'utf8' }).trim(),
  zip: { file: zipName, sha256: sha256(zip).toString('hex') },
  ...(crx ? { crx: { file: `${base}.crx`, sha256: sha256(crx).toString('hex'), extensionId: id, signatureVerified: true } } : {}),
  files: Object.fromEntries(files.map(file => [file.name, sha256(file.bytes).toString('hex')])),
  validation: 'Automated checks and artifact verification only; no live-site or installation acceptance.'
};
writeFileSync(path.join(output, `${base}-verification.json`), JSON.stringify(report, null, 2) + '\n');
console.log(JSON.stringify({ zip: zipName, files: files.length, ...(crx ? { crx: `${base}.crx`, extensionId: id, signatureVerified: true } : {}) }));
