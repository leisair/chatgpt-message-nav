# 平台拆分与迁移

日期：2026-11-04。当前版本：3.3.10。本仓库只支持 ChatGPT。

## 来源和功能边界

原项目：https://github.com/Reborn14/chatgpt-conversation-timeline （MIT）。
自维护拆分基线：`b8a360c17bf522027a251b7d7430f21bc1aaefcb`（3.3.8）。
完整基线：https://github.com/leisair/chatgpt-message-nav/tree/b8a360c17bf522027a251b7d7430f21bc1aaefcb
保留完整 Git 历史；Grok 另建独立仓库，Gemini 退出支持，DeepSeek 维持已移除状态。

保留消息导航、悬停预览、当前位置提示、星标、深浅主题、可中断跳转，以及高亮标注、编辑、复制、擦除和标注列表。
本次不重构站点运行逻辑，不新增跨平台功能。
旧的内部 Timeline 命名、CSS 选择器和通信协议保留，避免因产品改名造成兼容变化。

## 数据和身份

保留 `chatgptTimelineStars:<conversationId>`、`chatgptTimelineHighlights:<conversationId>` 网站 localStorage 键及既有格式。
保留 `timelineActive`、`timelineProviders.chatgpt`、`highlighterActive` 设置语义。
不同扩展 ID 的 chrome.storage 设置独立，不承诺自动迁移；用户可在新弹窗复现旧开关。
不删除旧平台数据。本地 CRX 沿用已有 ChatGPT 签名密钥；加载已解压目录和商店安装身份需分别对待。

## 同步记录

- 拆分、产品命名和打包配置：已同步，两个项目均具有独立入口、自动化和安装包。
- 站点运行代码：不适用，本次按基线原样保留各平台实现。
- 存储格式：不适用，本次未改变任何持久化字段或键。

以后修改通用导航交互或存储逻辑，应检查另一仓库，记录“已同步／不适用／待同步”，
并注明原因或对应提交。站点 DOM、路由、虚拟化修复独立处理。不提前抽取共用核心。

## 验证范围

本次验证使用静态检查、完整自动化回归、安装包文件与签名核对，以及 GitHub CI。
按用户要求不进行真实网站、日常浏览器或安装验收，也不创建 Release 或提交商店。
本地校验报告包含构建提交、文件清单、SHA-256 及签名身份；不会提交密钥或私有浏览器数据。

## 2026-11-05：单平台开关精简

已同步：ChatGPT 与 Grok 弹窗都移除网站分区，仅保留顶部总开关；ChatGPT 保留高亮开关。
读取旧设置时以全局与本站开关的交集显示状态；用户切换顶部开关时同时更新原有两项，
保留其他平台存储项及高亮偏好，不修改站点运行代码或持久化数据格式。
