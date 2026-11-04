# ChatGPT 对话导航

[English](README.md)

只为 **ChatGPT 网页版**提供对话内的消息导航。保留消息导航、悬停预览、当前位置提示、星标、深浅主题、可中断跳转，以及高亮标注、编辑、复制、擦除和标注列表。
另一个平台请使用独立的 [grok-message-nav](https://github.com/leisair/grok-message-nav)。

## 本地安装

1. 下载或克隆本仓库，或解压 `npm run package` 生成的 ZIP。
2. 打开 `chrome://extensions/`（Chrome）或 `edge://extensions/`（Edge）。
3. 开启开发者模式，选择“加载已解压的扩展程序”，加载仓库中的 `extension/`
   或解压后直接包含 `manifest.json` 的目录。
4. 在 ChatGPT 上停用旧多平台版本，避免出现重复的导航轴。

本独立维护版本尚未提交插件商店；原项目商店链接不会安装本版本。

## 已有数据和设置

保留原有 ChatGPT 星标和高亮标注的存储键及格式。
在相同浏览器资料和网站域名下使用，不要清理网站数据。
新的扩展 ID 不会自动继承旧扩展的开关设置，请在弹窗中重新设置；本版本不增加迁移工具。

## 开发与打包

需要 Node.js 22+、PowerShell 7 和 Playwright Chromium。安装依赖后执行
`npm test`；`npm run package` 生成 ZIP 和文件校验报告。
附加 `-- --key /私钥绝对路径.pem` 可生成并验证 CRX3，私钥必须仅保存在本机。
自动化测试使用隔离的无头页面，不连接日常登录窗口。
普通推送仅运行 CI，本次未创建 Release 或上架商店。

## 来源

基于 [Reborn14/chatgpt-conversation-timeline](https://github.com/Reborn14/chatgpt-conversation-timeline)，
由 leisair 独立维护，保留原作者版权和 [MIT 许可证](LICENSE)。
拆分来源和维护规则见[拆分说明](docs/maintenance/project-split.md)。
本项目与 OpenAI 无隶属关系。
