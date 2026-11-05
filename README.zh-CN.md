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
4. 点击高亮列表入口查看标注。浏览器工具栏中的扩展弹窗提供总开关和独立的高亮标注开关。

## 已有数据和设置

保留原有 ChatGPT 星标和高亮标注的存储键及格式。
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
