# ChatGPT 对话导航

[English](README.md) · **简体中文**　 [![v3.3.11](https://img.shields.io/badge/release-v3.3.11-087e61)](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11) [![Test](https://github.com/leisair/chatgpt-message-nav/actions/workflows/test.yml/badge.svg)](https://github.com/leisair/chatgpt-message-nav/actions/workflows/test.yml) [![MIT](https://img.shields.io/badge/license-MIT-52675f)](LICENSE)

在长对话里搜到之前的问题，点进回答，再一键回到刚才读的段落。适用于桌面版 Chrome 和 Edge 上的 ChatGPT 网页，操作界面为简体中文。

[**下载 v3.3.11 扩展 ZIP**](https://github.com/leisair/chatgpt-message-nav/releases/download/v3.3.11/chatgpt-message-nav-3.3.11.zip)　·　[安装与更新](#安装与更新)　·　[▶ 54 秒演示](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)　·　[更新记录](CHANGELOG.md)　·　[隐私政策](PRIVACY.md#简体中文)

![在 12 轮示例对话中，目录定位到东侧拱廊的晨光，回复中的关键句已标黄](docs/media/conversation.png)

> 右侧的一个节点对应一次提问。把鼠标移到导航轴中间，点目录按钮，输入「镜头」，就能从这段示例对话里找到之前比较 35 mm 和 50 mm 的问题。

## 安装与更新

1. [下载扩展 ZIP](https://github.com/leisair/chatgpt-message-nav/releases/download/v3.3.11/chatgpt-message-nav-3.3.11.zip)，解压到一个固定目录。无需安装 Node.js。
2. 在地址栏打开 `chrome://extensions/` 或 `edge://extensions/`，开启「开发者模式」。
3. 点击「加载已解压的扩展程序」，选中**直接包含 `manifest.json` 的目录**。如果下载的是 GitHub 的 Source code 源码包，请选里面的 `extension/` 子目录。
4. 刷新 [ChatGPT](https://chatgpt.com/)，打开一段有多轮提问的对话。在浏览器的扩展菜单中固定本扩展，方便打开设置和收藏库。

**更新前**，在「收藏库 → 备份 JSON」保存一份副本。把新版文件放回原目录，在扩展管理页点击「重新加载」，再刷新网页。尽量沿用同一个浏览器资料、扩展 ID 和网站域名。换安装方式后，收藏库和设置不会自动迁移。

<details>
<summary>核对 v3.3.11 下载文件</summary>

[Release 页](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11)中的独立安装包为 `chatgpt-message-nav-3.3.11.zip`，SHA-256 为

```text
43b9c09c078953b5ff3be572370e25c24a77765b8d8d4b81fa5cabf5fe08682e
```

Windows 上可在下载目录运行 `Get-FileHash .\chatgpt-message-nav-3.3.11.zip -Algorithm SHA256`。此值只对应上述 Release 附件。

</details>

## 找回问题和原句

| 想做什么 | 在哪里操作 |
| --- | --- |
| 看看以前问过什么 | 悬停节点或普通刻度可预览问题，点击跳转。长按节点切换星标，也可用预览里的收藏按钮。 |
| 搜索当前对话 | 在导航轴中部打开目录。紧凑索引可悬停或用键盘聚焦展开。切换「对话」与「高亮」，输入关键词，用 <kbd>↑</kbd> <kbd>↓</kbd> 选择，<kbd>Enter</kbd> 跳转，<kbd>Esc</kbd> 关闭。 |
| 读完旧消息接着读 | 在「设置 → 阅读设置」开启「显示『跳转前位置』按钮」。跳转后点返回箭头。也可切换平滑或即时跳转，开启拖动并调整导航轴位置。 |
| 给回复做标记 | 选中文字后挑一种颜色。点击标记可改色、复制或擦除。打开目录的「高亮」页签可搜索、回到原句或复制全部。 |
| 在其他对话中找收藏 | 点击浏览器工具栏的扩展图标，打开「收藏库」。按收藏内容或对话标题查找星标和高亮，点记录回到来源。 |

**整理摘录**时用「导出 Markdown」，**迁移收藏**时用「备份 JSON」和「导入 JSON」。两种导出都包含整个收藏库，即使当前只显示搜索结果。重复导入会跳过相同记录。旧版标记仍可在原对话查看，新增或编辑的记录会进入收藏库。

<details>
<summary>查看导航设置、收藏库和宣传片</summary>

| 导航设置 | 跨对话收藏 | 版面设置 |
| :---: | :---: | :---: |
| ![三个导航样式和跳转选项](docs/media/navigation.png) | ![按类型筛选星标和高亮](docs/media/library.png) | ![五项版面控制](docs/media/layout.png) |

[![观看 54 秒产品演示](docs/media/film-poster.png)](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4)

[播放演示](https://cdn.jsdelivr.net/gh/leisair/chatgpt-message-nav@7e6b19c289c6445600439e0ba010fec0190fc759/docs/media/message-navigator.mp4) · [下载 MP4](https://raw.githubusercontent.com/leisair/chatgpt-message-nav/refs/heads/maintain/main/docs/media/message-navigator.mp4) · 54 秒 · 1080p。影片用英文演示摄影选址流程，实际界面为简体中文。[示例与素材来源](docs/media/README.md)

</details>

## 分开调整正文和输入框

在「设置 → 版面」打开开关，展开面板。看宽表格时可以把**聊天正文调到 88%，输入框保留 60%**。超出正文宽度的表格可在回复内左右滚动。

![同一页的拍摄计划表格占 88% 宽度，下方输入框为 60%，旁边显示真实设置](docs/media/reading-columns.png)

- 两项宽度都可设为 30% 到 100%，初始值为 70%。旧版只有一个宽度设置时，两项先沿用旧值。还可分别调整字号、行高和段落间距。
- 拖动时在当前页预览，松开后应用到同一浏览器资料下的其他 ChatGPT 标签页。也可以输入数字并按回车。
- ↺ 恢复单项初始值，「重置全部」重置五项。**折叠面板会保留效果，关闭「版面」会清除版面自定义值**。想暂时隐藏界面并保留设置，可用顶部总开关。

## 数据存在哪里

扩展会读取当前对话生成目录。遇到分页时，它可能在你点击跳转之前，用现有会话向 ChatGPT 补读历史消息。扩展不把对话或收藏发送给开发者，没有广告或分析服务。

每段对话的星标和高亮保存在网站本地存储中。设置和收藏库存在扩展本地存储中，同一浏览器资料下的不同账号可能看到同一份收藏。原文和备份没有额外加密。总开关不会卸载页面脚本。了解如何完全停止处理、删除两处记录和保护导出文件，请读[隐私政策](PRIVACY.md#简体中文)。

## 常见问题

**看不到导航轴，或出现两条？** 检查是否在 ChatGPT 网页上、扩展有权访问该站点、总开关已开启。刷新页面。若同时安装过旧版多平台扩展，请停用其中一个。

**搜不到一段回答？** 「对话」搜索问题摘要，「高亮」搜索已标记的回复文字。它们不提供所有聊天的全文搜索。跨对话查询只覆盖收藏库中的记录。

**定位不到旧消息？** 先核对当前账号、对话分支和原消息是否仍可访问。长对话会按需加载早期消息。按 <kbd>Esc</kbd> 可中断定位。若网站更新后持续失效，请用虚构内容复现并[报告问题](https://github.com/leisair/chatgpt-message-nav/issues/new?template=bug-report.yml)。

## 反馈与开发

[报告问题](https://github.com/leisair/chatgpt-message-nav/issues/new?template=bug-report.yml) · [提出建议](https://github.com/leisair/chatgpt-message-nav/issues/new?template=feature-request.yml) · [贡献指南与本地构建](CONTRIBUTING.md) · [全部 Issues](https://github.com/leisair/chatgpt-message-nav/issues)

请勿在公开反馈中上传真实对话、对话链接、备份文件、Cookie 或令牌。兼容性测试使用隔离的模拟页面，无法保证 ChatGPT 每次更新后所有界面都保持一致。

本项目仅支持 ChatGPT 网页版。Grok 用户可使用独立的 [grok-message-nav](https://github.com/leisair/grok-message-nav)。项目基于 [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline)，由 [leisair](https://github.com/leisair) 独立维护，保留原作者版权和 [MIT 许可证](LICENSE)，与 OpenAI 无隶属关系。[项目拆分说明](docs/maintenance/project-split.md)
