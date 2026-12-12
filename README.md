# Message Navigator for ChatGPT

**English** · [简体中文](README.zh-CN.md) · [Install](#install) · [54-second demo](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

Search the questions in a long ChatGPT conversation, jump to a highlighted sentence, and return to the paragraph you were reading. Works in Chrome and Edge on the ChatGPT website.

[ChatGPT 对话导航 · 搜索问题、跨对话收藏、独立调整正文和输入框宽度。查看中文安装说明 →](README.zh-CN.md#安装)

[![Message Navigator for ChatGPT — Find your place in a long chat. Open the product film.](docs/media/film-poster.png)](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

[**▶ Watch the film**](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4) · [Download MP4](https://raw.githubusercontent.com/leisair/chatgpt-message-nav/refs/heads/maintain/main/docs/media/message-navigator.mp4) · 54 seconds · 1080p

Follow a photography location scout from a question about lenses to a saved note about the light under an arcade. The demo uses English labels. The extension interface is in Simplified Chinese.

## What's new in 3.3.11

| Navigate a conversation | Find saved passages | Adjust the reading layout |
| :---: | :---: | :---: |
| ![Settings with three navigation styles and reading controls](docs/media/navigation.png) | ![Saved questions and excerpts from two example chats](docs/media/library.png) | ![Layout with conversation width at 88% and composer width at 60%](docs/media/layout.png) |
| Choose nodes, ruler ticks or a compact index. | Search stars and highlights across chats. | Set different widths for replies and the message box. |

**Try a wider reading area.** In **Settings → Layout** (设置 → 版面), try 88% for the conversation and 60% for the composer. Wide tables scroll inside the reply. Font size, line height and paragraph spacing have separate controls.

## Install

1. [Download the source ZIP](https://github.com/leisair/chatgpt-message-nav/archive/refs/heads/maintain/main.zip) and extract it.
2. Open `chrome://extensions/` or `edge://extensions/` and enable **Developer mode**.
3. Click **Load unpacked** and choose the **`extension/`** folder inside the extracted repository. It contains `manifest.json`. If you already have the standalone extension ZIP, choose its extracted folder instead.
4. Refresh your ChatGPT tabs and open a conversation. Disable any earlier multi-platform version on ChatGPT to avoid duplicate navigation bars.

**Updating an unpacked copy?** Replace the files in the same extension folder, click **Reload** on the extensions page, then refresh ChatGPT. This independently maintained edition is available from this repository. The upstream store listing installs a different edition.

## Find a question and get back to reading

- Hover over a marker to preview the question. Click to jump, or long-press a node to star it. The ruler preview also has a star button.
- Open the directory from the middle of the rail. With the compact index, hover or focus it. Search for a few words, use ↑ and ↓ to select a question, then press Enter.
- In **Reading settings** (阅读设置), enable **跳转前位置** to return to the paragraph you left. You can also move the rail, reset its position, or choose smooth or instant jumps.

## Save a passage

Select text in a reply and choose a color. Click a highlight to change its color, copy it or remove it.

| Where to look | What you can find |
| --- | --- |
| **Directory → Highlights** (高亮) | Search excerpts in this conversation and jump to the original sentence. |
| **Extension popup → Saved Library** (收藏库) | Search saved text or conversation titles across chats. Reopen the source, remove an item, export Markdown or back up and restore JSON. |

## Adjust the layout

Layout is off by default. Both widths range from 30% to 100% and start at 70%. An existing single width carries over to both controls. Drag to preview in the active tab, then release to apply the change to other ChatGPT tabs in the same browser profile. You can also type a number and press Enter.

Use ↺ to reset one value or **重置全部** to reset all five. Collapse the section to keep the layout. Turning Layout off clears its custom values. The main switch pauses the extension and keeps your preferences.

## Data and backups

The extension reads the conversation to build the directory and may request earlier messages from ChatGPT when you jump. Per-chat stars and highlights use the site's local storage. Settings and the searchable library use extension-local storage. Older annotations remain in their original chats. New and edited items enter the library.

Keep the same browser profile, website domain and extension ID. A different extension ID has separate settings and library data. Back up the library before switching installations or clearing data. JSON backups include saved text and source links. Import skips duplicates.

<details>
<summary><strong>Development and packaging</strong></summary>

Use Node.js 22+, PowerShell 7 (`pwsh`) and Playwright Chromium.

```sh
npm ci
npx playwright install chromium
npm test
npm run package
# Optional signed CRX. Keep the key private and reuse it for updates.
npm run package -- --key /absolute/path/to/private-key.pem
```

Tests use isolated headless fixtures. Packaging writes a ZIP and a SHA-256 file manifest to `dist/`. With `--key`, it also creates a signed CRX3 and verifies the signature and extension ID. Ordinary pushes run CI. Releases are separate.

</details>

## Feedback and credits

[Report an issue](https://github.com/leisair/chatgpt-message-nav/issues) with the browser and extension versions, reproduction steps and whether the chat is long or branched. Remove private text from screenshots and logs.

Maintained by [leisair](https://github.com/leisair) for ChatGPT only. For Grok, see [grok-message-nav](https://github.com/leisair/grok-message-nav). Based on [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline) under the [MIT License](LICENSE). [Project history](docs/maintenance/project-split.md) · [Demo credits](docs/media/README.md). Independent of OpenAI.
