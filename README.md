# Message Navigator for ChatGPT

**English** · [简体中文](README.zh-CN.md)　 [![v3.3.11](https://img.shields.io/badge/release-v3.3.11-087e61)](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11) [![Test](https://github.com/leisair/chatgpt-message-nav/actions/workflows/test.yml/badge.svg)](https://github.com/leisair/chatgpt-message-nav/actions/workflows/test.yml) [![MIT](https://img.shields.io/badge/license-MIT-52675f)](LICENSE)

Find an earlier question in a long ChatGPT conversation, jump to a passage, then return to the paragraph you were reading. Works on the ChatGPT website in desktop Chrome and Edge. **The controls are in Simplified Chinese.**

[**Download v3.3.11 ZIP**](https://github.com/leisair/chatgpt-message-nav/releases/download/v3.3.11/chatgpt-message-nav-3.3.11.zip) · [Install and update](#install-and-update) · [▶ 54-second demo](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4) · [Changelog](CHANGELOG.md) · [Privacy](PRIVACY.md)

![A twelve-question photo scouting chat with the directory open, the fourth question selected and a passage about morning light highlighted](docs/media/conversation.png)

> Each dot represents one question. In this sample chat, open the directory in the middle of the rail and type “镜头” (lens) to find the earlier discussion about choosing between 35 mm and 50 mm.

## Install and update

1. [Download the extension ZIP](https://github.com/leisair/chatgpt-message-nav/releases/download/v3.3.11/chatgpt-message-nav-3.3.11.zip) and extract it to a permanent folder. No build tools are needed.
2. Open `chrome://extensions/` or `edge://extensions/` in the address bar and turn on **Developer mode**.
3. Click **Load unpacked** and choose the **folder that directly contains `manifest.json`**. If you downloaded GitHub's source archive, choose its `extension/` subfolder.
4. Refresh [ChatGPT](https://chatgpt.com/) and open a conversation with several questions. Pin the extension in your browser for quick access to settings and saved items.

**Before updating**, open 收藏库 (Library) and select 备份 JSON (Back up JSON). Replace the files in the original folder, click **Reload** on the extensions page, then refresh ChatGPT. Keep the same browser profile, extension ID and site domain where possible. Settings and the library do not automatically transfer to a new extension ID.

<details>
<summary>Verify the v3.3.11 download</summary>

The SHA-256 of the [release attachment](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11) named `chatgpt-message-nav-3.3.11.zip` is

```text
43b9c09c078953b5ff3be572370e25c24a77765b8d8d4b81fa5cabf5fe08682e
```

On Windows, run `Get-FileHash .\chatgpt-message-nav-3.3.11.zip -Algorithm SHA256` in the download folder. GitHub's source archives have different hashes.

</details>

## Find questions and passages

| Goal | What to do |
| --- | --- |
| Preview or star a question | Hover over a dot or ruler tick to preview it. Click to jump. Hold a dot to toggle a star, or use the bookmark in the preview. |
| Search the current chat | Open the directory near the middle of the rail. In compact mode, hover or focus the index. Choose 对话 (Questions) or 高亮 (Highlights), type a keyword, use <kbd>↑</kbd> <kbd>↓</kbd> to choose a result and <kbd>Enter</kbd> to jump. <kbd>Esc</kbd> closes the panel. |
| Return after a detour | Under 设置 → 阅读设置 (Reading settings), enable the 跳转前位置 option. Click the return arrow after a jump. You can also enable dragging to move the rail and choose smooth or instant jumps. |
| Mark a passage | Select text in a reply and choose a color. Click an existing highlight to recolor, copy or erase it. The Highlights tab lets you search excerpts, revisit a sentence or copy all highlights in this chat. |
| Revisit a different chat | Open 收藏库 (Library) from the toolbar. Search saved text or conversation titles, filter by stars or highlights, then click a result to open its source. |

**Export Markdown** to read your notes elsewhere. Use **JSON** for backup and restore. Both exports include the entire library, even with an active filter. Import skips duplicate records. Older marks remain in their original chats. Creating or editing a mark adds it to the library.

<details>
<summary>See the controls and the product film</summary>

| Navigation | Saved library | Reading layout |
| :---: | :---: | :---: |
| ![Three rail styles and jump settings](docs/media/navigation.png) | ![Stars and highlights in the library](docs/media/library.png) | ![Five reading controls](docs/media/layout.png) |

[![Play the 54-second product film](docs/media/film-poster.png)](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

[Watch the demo](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4) · [Download MP4](https://raw.githubusercontent.com/leisair/chatgpt-message-nav/refs/heads/maintain/main/docs/media/message-navigator.mp4) · 54 seconds · 1080p. The film follows a fictional photo scouting session and uses English demo labels. The shipping controls are in Simplified Chinese. [Media notes and credits](docs/media/README.md)

</details>

## Set two different widths

Enable 版面 (Layout) in the toolbar popup and expand the panel. For wide tables, try **88% for the conversation and 60% for the composer**. A table wider than the reading column can scroll horizontally inside the reply.

![A wide shot list, narrower composer and the corresponding 88% and 60% controls](docs/media/reading-columns.png)

- Both widths range from 30% to 100% and start at 70%. A previous single width becomes the initial value for both. Text size, line height and paragraph spacing are independent.
- Drag a slider to preview the current page. Release to apply it to other ChatGPT tabs in this browser profile. You can also type a value and press Enter.
- Use ↺ to reset one value or 重置全部 to reset all five. **Collapsing the panel keeps your choices. Turning Layout off clears them.** The top switch pauses the interface while preserving settings.

## Where your data goes

The extension reads the conversation to build its directory. For paginated chats, it may request earlier messages from ChatGPT using the existing session before you click a marker. It sends no chats or saves to the developer and has no advertising or analytics service.

The site’s local storage holds per-chat stars and highlights. Extension storage holds settings and the library, which can be visible to different accounts in the same browser profile. Saved text and exports have no additional encryption. The top switch does not unload the page script. See the [privacy policy](PRIVACY.md) for how to stop processing, clear both stores and protect backups.

## Troubleshooting

**No rail, or two rails?** Check site access and the main switch, then reload the ChatGPT tab. If you also installed the older multi-platform extension, disable one copy on ChatGPT.

**Missing a reply in search?** The Questions tab searches prompt summaries. The Highlights tab searches passages you marked. Cross-chat search is limited to saved items. There is no full-text index of every chat.

**A jump cannot find a message?** Check the account, conversation branch and whether the source still exists. Long conversations can load older messages on demand. Press <kbd>Esc</kbd> to stop a pending jump. If a site change breaks navigation, [report it](https://github.com/leisair/chatgpt-message-nav/issues/new?template=bug-report.yml) with a fictional example.

## Support and development

[Report a bug](https://github.com/leisair/chatgpt-message-nav/issues/new?template=bug-report.yml) · [Suggest a feature](https://github.com/leisair/chatgpt-message-nav/issues/new?template=feature-request.yml) · [Contribute and build](CONTRIBUTING.md) · [All issues](https://github.com/leisair/chatgpt-message-nav/issues)

Keep private conversations, chat URLs, backups, cookies and tokens out of public reports. Automated tests use isolated pages that simulate ChatGPT. Live site changes can affect compatibility.

This repository supports the ChatGPT website only. For Grok, see [grok-message-nav](https://github.com/leisair/grok-message-nav). Derived from [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline) and independently maintained by [leisair](https://github.com/leisair) under the [MIT license](LICENSE), with the original copyright retained. This project is not affiliated with OpenAI. [Project history](docs/maintenance/project-split.md)
