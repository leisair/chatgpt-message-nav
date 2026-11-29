# ChatGPT 对话导航

[**English**](README.md) | **简体中文**

Message Navigator for ChatGPT 是一个为 **ChatGPT 网页长对话**提供消息导航和阅读标注的浏览器扩展，帮助你找到之前的问题、标记重要内容，并回到正在阅读的位置。

本项目只支持 ChatGPT。Grok 请使用独立的 [grok-message-nav](https://github.com/leisair/grok-message-nav)。

## 功能

- **消息导航**：通过对话旁的导航轴，跳转到指定问题。
- **预览与位置提示**：悬停查看问题内容，随阅读位置更新当前节点提示。
- **星标收藏**：标记重要问题，方便再次查找。
- **文字高亮**：为 ChatGPT 回复中的文字添加高亮，支持修改颜色、复制、擦除和标注列表。
- **阅读控制**：支持浅色和深色主题，可中断跳转，并通过弹窗控制扩展及高亮功能。

## 本地安装

1. 下载或克隆本仓库，或解压 `npm run package` 生成的 ZIP。
   下载 GitHub 源码时，点击仓库的 **Code → Download ZIP**，先解压再继续。
2. 打开 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge）。
3. 开启开发者模式，选择“加载已解压的扩展程序”，加载仓库中的 `extension/`
   或解压后直接包含 `manifest.json` 的目录。
4. 在 ChatGPT 上停用旧多平台版本，避免出现重复的导航轴。

本独立维护版本尚未提交插件商店；原项目商店链接不会安装本版本。

## 使用方法

1. 打开一段 ChatGPT 对话，点击导航轴上的节点跳转到对应问题；悬停可预览问题内容。
2. 长按节点，可以添加或取消星标。
3. 选中 ChatGPT 回复中的文字，在浮动工具栏中选择高亮颜色；点击已有高亮，可以修改、复制或擦除。
4. 用「本对话高亮」查看当前回复摘录。打开浏览器工具栏扩展弹窗里的「收藏库」，可搜索所有新增星标和高亮，跳到来源位置、删除、导出 Markdown，或用 JSON 备份和恢复。
5. 弹窗提供节点、普通刻度和紧凑索引三种样式。节点和刻度的中部按钮可展开当前对话目录；紧凑索引可直接悬停或聚焦展开。输入关键词筛选，方向键选轮次，回车跳转。在刻度预览右上角也能收藏问题。
6. 阅读设置可固定目录、拖动整条轴、恢复默认位置，或在平滑与即时跳转间切换。开启「返回刚才的位置」后，成功跳转会在轴旁显示返回按钮，回到本次跳转前读到的段落。

## 已有数据和设置

原有星标和高亮继续在原对话中可用。收藏库从新增或编辑的标注开始建立本地索引。JSON 备份包含所收藏的问题和摘录，重复导入会跳过相同记录。
在相同浏览器资料和网站域名下使用，不要清理网站数据。
新的扩展 ID 不会自动继承旧扩展的开关设置，请在弹窗中重新设置；本版本不增加迁移工具。

## 开发与打包

需要 Node.js 22+、PowerShell 7（`pwsh`）和 Playwright Chromium。

```sh
npm ci
npx playwright install chromium
npm test
npm run package
# 可选：生成签名 CRX；私钥仅保存在本机，后续更新沿用同一把密钥。
npm run package -- --key /私钥绝对路径.pem
```

打包命令会在 `dist/` 下生成 ZIP，以及包含 SHA-256 和逐文件清单的校验报告。
附加 `--key` 时，还会生成 CRX3，并验证其签名和扩展 ID。
自动化测试使用隔离的无头页面，不连接日常登录窗口。
普通推送仅运行 CI；发布 Release 需要单独执行发布操作。

## 来源

基于 [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline)，
由 leisair 独立维护，保留原作者版权和 [MIT 许可证](LICENSE)。
拆分来源和维护规则见[拆分说明](docs/maintenance/project-split.md)。
本项目与 OpenAI 无隶属关系。

## 问题反馈

遇到问题或有功能建议，请到 [Issues](https://github.com/leisair/chatgpt-message-nav/issues) 反馈。
导航相关问题请附上浏览器版本、扩展版本、复现步骤，以及对话是否较长或使用了分支。
分享截图或日志前，请移除私人对话内容。
