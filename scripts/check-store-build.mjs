// Run on a freshly extracted store ZIP. Keep the user-facing GitHub build unchanged.
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

assert.ok(process.argv[2], 'Pass the directory containing the extracted store manifest');
const build = resolve(process.argv[2]);
const source = fileURLToPath(new URL('../extension/', import.meta.url));
const json = file => JSON.parse(readFileSync(file, 'utf8'));
const files = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(item => !item.isDirectory())
  .map(item => relative(dir, join(item.parentPath, item.name)).replaceAll('\\', '/'))
  .sort();
const locales = ['zh_CN', 'en'];
const messages = locale => `_locales/${locale}/messages.json`;
const original = json(join(source, 'manifest.json'));
const manifest = json(join(build, 'manifest.json'));
assert.deepEqual(manifest, {
  ...original,
  name: '__MSG_extensionName__',
  description: '__MSG_extensionDescription__',
  action: { ...original.action, default_title: '__MSG_extensionName__' },
  default_locale: 'zh_CN',
  homepage_url: 'https://github.com/leisair/chatgpt-message-nav'
});
const originals = files(source);
assert.deepEqual(files(build), originals.concat(locales.map(messages)).sort());
for (const name of originals) {
  if (name === 'manifest.json') continue;
  assert.ok(readFileSync(join(source, name)).equals(readFileSync(join(build, name))), name);
}
for (const locale of locales) {
  const data = json(join(build, messages(locale)));
  assert.equal(data.extensionName.message, 'Message Navigator · 对话导航');
  const summary = data.extensionDescription.message;
  assert.ok(summary.includes('ChatGPT') && summary.length <= 132, locale);
  if (locale === 'en') assert.match(summary, /Simplified Chinese/);
}
console.log(`Verified ${manifest.version} store metadata, both locales and ${originals.length - 1} unchanged files.`);
