import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const extensionRoot = path.join(root, 'extension');
const manifest = JSON.parse(readFileSync(path.join(extensionRoot, 'manifest.json'), 'utf8'));
const packageJson = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));
const packageLock = JSON.parse(readFileSync(path.join(root, 'package-lock.json'), 'utf8'));
assert.equal(packageLock.version, packageJson.version, 'lockfile version must match package.json');
assert.equal(packageLock.packages[''].version, packageJson.version, 'lockfile root version must match package.json');

assert.equal(
  packageJson.version,
  manifest.version,
  'package.json and extension/manifest.json versions must match'
);

for (const contentScript of manifest.content_scripts || []) {
  for (const relativePath of [...(contentScript.js || []), ...(contentScript.css || [])]) {
    assert.ok(
      existsSync(path.join(extensionRoot, relativePath)),
      `manifest references a missing extension file: ${relativePath}`
    );
  }
}

const scripts = readdirSync(extensionRoot)
  .filter(fileName => fileName.endsWith('.js'))
  .sort();

for (const fileName of scripts) {
  const result = spawnSync(process.execPath, ['--check', path.join(extensionRoot, fileName)], {
    encoding: 'utf8'
  });
  assert.equal(
    result.status,
    0,
    `JavaScript syntax check failed for ${fileName}\n${result.stderr || result.stdout}`
  );
}

console.log(`ok - manifest, version, referenced files, and ${scripts.length} extension scripts`);
