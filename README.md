# Message Navigator for ChatGPT

[简体中文](README.zh-CN.md)

A browser extension for navigating messages in **ChatGPT web conversations**.
Message navigation with previews, current-position tracking, stars, light/dark themes, cancellable jumps, and text highlighting with editing, copying, erasing and a highlight list.
Only ChatGPT is supported. The companion project is [grok-message-nav](https://github.com/leisair/grok-message-nav).

## Install locally

1. Download or clone this repository, or extract a ZIP produced by `npm run package`.
2. Open `chrome://extensions/` (Chrome) or `edge://extensions/` (Edge).
3. Enable Developer mode, choose **Load unpacked**, and select the repository's
   `extension/` directory, or the extracted package directory containing `manifest.json`.
4. Disable the old multi-platform extension on ChatGPT to avoid duplicate navigation bars.

This independently maintained version has not been submitted to an extension store.
The upstream store listing does not install this version.

## Existing data and settings

Existing ChatGPT stars and highlights retain their original website-local storage keys and formats.
Use the same browser profile and website origin; do not clear website data.
A different extension ID has separate extension settings: reapply your enable/disable
preferences in the popup. No automatic settings migration is included.

## Development

Node.js 22+, PowerShell 7 (`pwsh`), and Playwright Chromium are required.

```sh
npm ci
npx playwright install chromium
npm test
npm run package
# Optional signed CRX; keep the PEM private and reuse it for future updates:
npm run package -- --key /absolute/path/to/private-key.pem
```

The package command produces a ZIP and a SHA-256/file-manifest report in `dist/`;
with `--key` it also produces and verifies a CRX3 signature and extension ID.
Tests use isolated headless fixtures, without accessing a signed-in browser.
Ordinary pushes run CI; release publishing requires a separate explicit action.

## Origin and maintenance

Based on [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline).
See [split and migration notes](docs/maintenance/project-split.md) for source provenance,
the preserved data formats and cross-project synchronization policy.
Maintained independently; not affiliated with OpenAI.
Licensed under [MIT](LICENSE); original copyright is retained.
