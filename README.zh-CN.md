# ChatGPT 对话导航

[English](README.md) · **简体中文** · [安装方法](#安装) · [54 秒演示](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

长对话读到一半，想回头查一句话？在目录里搜到之前的问题，点进回答，再一键回到刚才读的段落。支持 Chrome 和 Edge 上的 ChatGPT 网页版。

[![ChatGPT 对话导航宣传片，点击打开 54 秒演示](docs/media/film-poster.png)](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

[**▶ 播放宣传片**](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4) · [下载 MP4](https://raw.githubusercontent.com/leisair/chatgpt-message-nav/refs/heads/maintain/main/docs/media/message-navigator.mp4) · 54 秒 · 1080p

跟着一次摄影选址对话，找回关于镜头的提问，标出东侧拱廊的光线变化，再从收藏库回到原句。片中使用英文演示，扩展实际界面为简体中文。

## 3.3.11 新功能

| 对话导航 | 跨对话收藏 | 阅读版面 |
| :---: | :---: | :---: |
| ![导航设置中可选节点、普通刻度和紧凑索引](docs/media/navigation.png) | ![收藏库中的示例问题与高亮摘录](docs/media/library.png) | ![版面设置中聊天正文宽度为 88%，输入框宽度为 60%](docs/media/layout.png) |
| 三种导航样式，支持搜索问题和返回原位置。 | 在一个地方查找不同对话里的星标和高亮。 | 正文和输入框可以分开调宽。 |

**读长文或看表格时**，可以试试在「设置 → 版面」里把聊天正文调到 88%，输入框保留 60%。宽表格可以在回复内左右滚动。正文字号、行高和段落间距也能单独调整。

## 安装

1. [下载源码 ZIP](https://github.com/leisair/chatgpt-message-nav/archive/refs/heads/maintain/main.zip) 并解压。
2. 在 Chrome 打开 `chrome://extensions/`，或在 Edge 打开 `edge://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选择源码里的 **`extension/` 文件夹**。打开这个文件夹就能看到 `manifest.json`。如果拿到的是单独的扩展 ZIP，直接选择解压后包含该文件的目录。
4. 刷新 ChatGPT 标签页，打开一段对话。如果装过旧版多平台扩展，请在 ChatGPT 上停用旧版，避免出现两条导航轴。

**更新已加载的扩展**时，将新文件放回原来的扩展目录，在扩展管理页点「重新加载」，然后刷新 ChatGPT。本版本由 leisair 独立维护，原项目的商店链接会安装其他版本。

## 查找之前的问题

- **预览和跳转**　鼠标悬停在导航标记上可预览问题，点击即可跳转。长按节点可以添加或取消星标，普通刻度也能通过预览框里的星标按钮收藏。
- **搜索目录**　点击导航轴中间的按钮打开目录。使用紧凑索引时，悬停或聚焦即可展开。输入关键词，用 ↑ 和 ↓ 选择问题，按回车跳转。
- **回到刚才的段落**　在「阅读设置」里开启「显示『跳转前位置』按钮」。查完资料，点击轴旁的返回按钮即可接着读。这里还可以开启拖动导航轴、恢复默认位置，或切换平滑和即时跳转。

## 标记一句话，以后再看

选中回复中的文字，在工具栏里挑一种高亮颜色。点击已有高亮可以换色、复制或擦除。

| 从哪里找 | 可以做什么 |
| --- | --- |
| 悬浮目录 → **高亮** | 搜索当前对话的摘录，点击跳回原句。 |
| 扩展弹窗 → **收藏库** | 按收藏内容或对话标题跨对话搜索，回到来源、移除记录、导出 Markdown，或用 JSON 备份和恢复。 |

## 调整版面

「版面」默认关闭。聊天正文和输入框的宽度都能在 30% 到 100% 之间调整，默认值为 70%。如果之前只设置过一个宽度，两项会先沿用原来的值。拖动时在当前页预览，松开后同步到同一浏览器资料下的其他 ChatGPT 标签页。也可以输入数字并按回车。

点击 ↺ 恢复单项初始值，点击「重置全部」恢复五项初始值。折叠面板会保留效果。关闭「版面」会清空版面自定义值，顶部总开关则会暂停扩展并保留设置。

## 数据与备份

扩展会读取对话来生成目录，跳转时可能向 ChatGPT 请求更早的消息。每段对话的星标和高亮保存在网站本地存储中，偏好和收藏库保存在扩展本地存储中。旧标注仍可在原对话中查看，新增或编辑的记录会进入收藏库。

请尽量保持浏览器资料、网站域名和扩展 ID 一致。更换扩展 ID 后，设置和收藏库不会自动迁移。更换安装方式或清理数据前，建议先备份收藏库。JSON 文件包含收藏原文和来源链接，请妥善保存。重复导入会跳过相同记录。

<details>
<summary><strong>开发与打包</strong></summary>

需要 Node.js 22+、PowerShell 7（`pwsh`）和 Playwright Chromium。

```sh
npm ci
npx playwright install chromium
npm test
npm run package
# 如需签名 CRX，请在本地保管私钥并在更新时沿用。
npm run package -- --key /私钥绝对路径.pem
```

自动化测试使用隔离的无头浏览器。打包命令会在 `dist/` 下生成 ZIP、SHA-256 校验值和逐文件清单。附加 `--key` 时还会生成 CRX3，并验证签名和扩展 ID。普通推送运行 CI，发布 Release 需要单独操作。

</details>

## 反馈与来源

遇到问题，请到 [Issues](https://github.com/leisair/chatgpt-message-nav/issues) 提交浏览器版本、扩展版本和复现步骤。导航问题请说明是否为长对话或分支对话。分享截图和日志前，请移除私人对话内容。

本项目仅支持 ChatGPT。Grok 用户可使用 [grok-message-nav](https://github.com/leisair/grok-message-nav)。本项目基于 [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline)，由 [leisair](https://github.com/leisair) 独立维护，保留原作者版权和 [MIT 许可证](LICENSE)，与 OpenAI 无隶属关系。[项目拆分说明](docs/maintenance/project-split.md) · [宣传片制作说明](docs/media/README.md)
