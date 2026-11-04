> 历史记录：本文描述拆分前的状态。当前范围与维护规则见 [平台拆分说明](../maintenance/project-split.md)。

# Fork Maintenance Strategy

这份文档记录本 fork 的维护策略和产品方向。它面向维护者，不是用户安装说明。

## 背景

上游项目已经较久没有明显维护，但本 fork 仍然希望保留向上游提交小型 PR 的可能。同时，维护者有自己的日常使用需求，插件可能会从单一的对话时间轴，逐步演化成更综合的 AI 网页增强插件。

因此，本 fork 采用双轨策略：

- 上游兼容轨：每个修复或平台支持保持小分支，方便单独向上游提交 PR。
- 自维护产品轨：把已验证、符合个人使用习惯的改动合入自用主线，持续发布和日常使用。

## 分支策略

### 上游兼容分支

每个上游友好的改动使用独立分支，分支只解决一个主题。

示例：

```text
fix/chatgpt-marker-collapse-fallback
fix/tooltip-hover-stability
feature/grok-support
```

这些分支应该尽量：

- 从 `origin/main` 或最新上游基线创建。
- 避免混入无关功能、个人偏好、打包产物。
- 保持 commit 和 PR 描述聚焦。
- 即使上游长期未合并，也不要阻塞后续自用开发。

### 自维护集成分支

2026-10-09 已建立长期自用集成分支：

```text
maintain/main
```

该分支从已验证的本地 3.3.3 归档基线建立，没有设置上游跟踪。它用于集成本地自动化通过的改动；真实浏览器验收及发布另行记录。

推荐合并方式：

```bash
git switch -c perf/example maintain/main
# 实施和验证后
git switch maintain/main
git merge --ff-only perf/example
```

之后日常加载、测试、打包和发布都优先基于该集成分支。

本轮性能维护的边界、分阶段提交、恢复方法和验收状态见 [3.3.4 性能验收记录](runtime-performance-3.3.4.md)。用户收藏、高亮存储及外部 API 保持原有格式。保留正式历史分支，不自动将旧 worktree 实现合入自维护主线。

## PR 策略

向上游提交 PR 时继续遵循小而清晰的原则。

推荐拆分：

- 一个 PR 修一个行为缺陷。
- 一个 PR 支持一个新 provider。
- 一个 PR 只做必要文档更新。

不推荐：

- 把 Grok 支持、tooltip 修复、个人偏好功能混在同一个 PR。
- 为了等上游合并而停止维护自用分支。
- 在上游 PR 中引入明显偏个人工作流的功能。

## 产品方向

原项目主线是 conversation timeline。本 fork 可以逐步扩展为更综合的 AI 网页增强插件，但需要避免一次性失控。

建议把功能分成三层：

1. 时间轴核心层
   - 多 provider 时间轴。
   - marker 跳转、tooltip、星标、虚拟化兼容。
   - 这部分尽量保持上游可接受。

2. 通用浏览增强层
   - 更好的会话定位、当前段落追踪、快捷跳转。
   - 更稳定的滚动和阅读体验。
   - 可跨 ChatGPT、Gemini、Grok 复用。

3. 个人工作流层
   - 面向维护者自己日常 ChatGPT 使用习惯的功能。
   - 可以更激进，但应默认可关闭。
   - 不一定适合提交给上游。

当一个新功能明显脱离“时间轴”主题时，先放入自维护集成分支验证，再决定是否拆成独立模块或独立扩展。

## 功能准入原则

新增功能前先问四个问题：

1. 这是修复通用问题，还是个人偏好？
2. 它是否能在多个 AI 网站复用？
3. 它是否应该默认开启？
4. 它能否通过 provider 开关或功能开关关闭？

推荐默认策略：

- 通用稳定性修复：可以进入上游兼容分支。
- 新 provider 支持：独立 feature 分支。
- 个人效率功能：先进入自维护集成分支，默认可关闭。
- 大型方向变化：先写内部设计文档，再实现。

## 发布与打包

不要把 `.crx`、`.pem` 或其他本地打包产物混进上游 PR。

自维护发布可以单独记录版本，例如：

```text
upstream version: 3.3.0
fork version: 3.3.0-fork.1
```

如果后续要长期发布 fork，可以再补充：

- fork 名称。
- 图标和描述是否需要区分上游。
- Chrome Web Store 或私有安装方式。
- changelog 规则。

## 当前建议

短期内建议维持三条线：

```text
fix/chatgpt-marker-collapse-fallback
fix/tooltip-hover-stability
feature/grok-support
```

并新建一个自用集成分支：

```text
maintain/main
```

后续个人功能先进入 `maintain/main` 或从它切出的 `feature/*` 分支。等功能稳定、边界清楚后，再判断是否值得整理成上游 PR。

## 2026-10-10

移除 DeepSeek 适配、注入入口和设置项。保留已有收藏与高亮数据。

### 3.3.5 packaging

- Local CRX/ZIP: `dist/chatgpt-conversation-timeline-3.3.5.*`.
- Existing signing key and extension ID verified: `nbpleifolenlnghompfcheflncodlfoj`.
- Both archives contain 22 files matching the current extension source exactly; DeepSeek assets are absent.
- Full automated suite and popup state checks passed before the version update; project validation passed again after synchronizing 3.3.5 metadata.
- Packaged from `maintain/main`; source and version metadata are committed together for 3.3.5. No automatic installation or public release performed. Real-browser acceptance for this removal remains pending.
- Packaging verification records were removed when the user deleted `git-backups`. Old packages were removed; the root `extension.crx` now matches the retained 3.3.5 package in `dist`. The signing key remains local and ignored by Git.

## 2026-10-18 — 3.3.6

- 修复多次切换对话后时间轴无法恢复：按对话归属和消息标识识别缓存及复用节点，并等待缓存视图恢复显示后初始化。
- 新增缓存对话连续往返、延迟显示、路由变化前后节点复用的浏览器回归测试；完整自动化套件及 `git diff --check` 通过。
- 用户反馈实际网页中连续切换多次对话，未再出现消息轴丢失。此反馈针对修复源码，生成的安装包尚未单独安装验证。
- 本地包：`dist/chatgpt-conversation-timeline-3.3.6.crx` / `.zip`；两个包各含 22 个文件，逐文件与 `extension` 源码一致。
- 沿用原密钥；CRX3 签名及扩展 ID `nbpleifolenlnghompfcheflncodlfoj` 验证通过。根目录 `extension.crx` 与新版 CRX 一致，SHA-256 为 `b0a8919c4322df92eb21a51f39236341d014d64a661a4b8234f7bd7d7030de2f`。
- 本轮仅更新本地源码、版本及安装包，未提交或推送。
