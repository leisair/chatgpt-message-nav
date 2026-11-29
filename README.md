# Message Navigator for ChatGPT · ChatGPT 对话导航

**English** | [**简体中文**](README.zh-CN.md)

为 ChatGPT 网页长对话提供消息导航、预览、星标和高亮标注。[阅读完整中文说明与安装步骤 →](README.zh-CN.md)

A browser extension for navigating messages in **ChatGPT web conversations**.
Find earlier questions, follow your reading position, and annotate important passages in long conversations.
Only ChatGPT is supported. The companion project is [grok-message-nav](https://github.com/leisair/grok-message-nav).

## Features

- **Message navigation:** jump to a question from the navigation bar beside the conversation.
- **Previews and position tracking:** preview a question on hover and follow your current reading position.
- **Stars:** mark important questions so they are easier to find again.
- **Text highlights:** highlight text in ChatGPT replies, change its color, copy or erase it, and review the highlight list.
- **Reading controls:** light/dark themes, cancellable jumps, and a popup to control the extension and highlighting.

## Install locally

1. Download or clone this repository, or extract a ZIP produced by `npm run package`.
   For GitHub's source ZIP, use **Code → Download ZIP**, then extract it first.
2. Open `chrome://extensions/` (Chrome) or `edge://extensions/` (Edge).
3. Enable Developer mode, choose **Load unpacked**, and select the repository's
   `extension/` directory, or the extracted package directory containing `manifest.json`.
4. Disable the old multi-platform extension on ChatGPT to avoid duplicate navigation bars.

This independently maintained version has not been submitted to an extension store.
The upstream store listing does not install this version.

## Usage

1. Open a ChatGPT conversation. Click a node on the navigation bar to jump to its question; hover over it to preview the text.
2. Long-press a node to add or remove a star.
3. Select text in a ChatGPT reply and choose a highlight color from the selection toolbar. Click an existing highlight to edit, copy or erase it.
4. The in-chat highlight list shows excerpts from the current conversation. Open the Saved Library from the extension popup to search recent and future saves from any conversation, revisit or remove an item, export Markdown, or back up and restore via JSON.
5. Choose nodes, ruler ticks or a compact index. The middle button on nodes and ticks opens a searchable conversation directory. Hover or focus the compact index to open the same directory. The ruler preview also provides a bookmark button.
6. Reading settings let you pin the directory, drag or reset the rail, choose smooth or instant jumps, and enable returning to the paragraph you were reading before your last jump.

## Existing data and settings

Existing ChatGPT stars and highlights retain their original website-local storage keys and formats. Newly collected or edited items appear in the extension-local library. Duplicate backup entries are skipped on import.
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

## Feedback

Report problems or suggestions in [Issues](https://github.com/leisair/chatgpt-message-nav/issues).
For navigation problems, include your browser version, extension version, steps to reproduce,
and whether the conversation is long or uses a branch. Remove private conversation content from screenshots and logs before sharing.
