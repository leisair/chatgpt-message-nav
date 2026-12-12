# Changelog · 更新记录

[English guide](README.md) · [中文指南](README.zh-CN.md) · [Releases](https://github.com/leisair/chatgpt-message-nav/releases)

## 3.3.11

[Download ZIP / 下载扩展](https://github.com/leisair/chatgpt-message-nav/releases/download/v3.3.11/chatgpt-message-nav-3.3.11.zip) · [Release notes](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11) · [Changes since 3.3.10](https://github.com/leisair/chatgpt-message-nav/compare/ca66db1...v3.3.11)

- Search the current conversation’s questions and highlights. Use dots, a ruler or a compact index, drag the rail, choose instant or smooth jumps and optionally return to the previous reading position.
- Find stars and excerpts across conversations in the toolbar library. Export Markdown, back up to JSON and restore without adding duplicate records.
- Set the reading column and composer widths independently. Adjust text size, line height and paragraph spacing. Wide tables can scroll within the reply when Layout is on.
- Improve navigation when ChatGPT loads a long history in sections, including interrupted jumps and switching between chats.

**Upgrade notes.** Back up the library before changing installations. Old site-only marks remain available in their original chats. Adding or editing a mark puts it in the library. An older width preference initializes both width settings. Turning Layout off clears custom layout values.

### 中文

- 在当前对话内搜索问题和高亮，支持节点、普通刻度和紧凑索引。可开启拖动导航轴、返回跳转前位置，并在平滑与即时跳转间切换。
- 从工具栏收藏库跨对话查找星标和摘录，导出 Markdown，用 JSON 备份和恢复，重复导入会跳过相同记录。
- 聊天正文和输入框可分别调宽，同时可调正文字号、行高和段落间距。开启「版面」后，宽表格可在回复内横向滚动。
- 改善长对话的分段加载、跳转中断和切回对话时的定位。

**升级提示**　更换安装方式前请先备份。只保存在网站中的旧标记仍可在原对话查看，新增或编辑后会进入收藏库。旧版单一宽度会作为两项宽度的初始值。关闭「版面」会清除自定义版面值。

## 3.3.10

[Source snapshot / 源码快照](https://github.com/leisair/chatgpt-message-nav/tree/ca66db1)

The standalone ChatGPT edition kept question previews, stars and reply highlights. It combined the main enable controls in the popup. See the [project split](docs/maintenance/project-split.md) for the earlier multi-platform history.

独立的 ChatGPT 版本保留问题预览、星标与回复高亮，合并弹窗中的启用开关。更早的多平台历史请参阅[拆分说明](docs/maintenance/project-split.md)。
