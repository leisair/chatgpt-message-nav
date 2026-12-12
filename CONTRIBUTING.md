# Contributing · 参与维护

[Report a problem / 反馈问题](https://github.com/leisair/chatgpt-message-nav/issues/new?template=bug-report.yml) · [Feature request / 功能建议](https://github.com/leisair/chatgpt-message-nav/issues/new?template=feature-request.yml) · [Privacy / 隐私](PRIVACY.md)

## Reproduce a problem safely

Use a new conversation with invented content. Include the browser and extension versions, installation method, steps, expected result and actual result. For navigation or layout, include the selected rail style, whether the chat was long or branched, the browser zoom and relevant layout values.

Issues are public. Leave out real chats, conversation URLs, backup files, credentials and raw network traces. For a security concern, post only a general request for a private contact channel. Do not publish exploit details or sensitive material.

## Development

Use Node.js 22 or newer, PowerShell 7 (`pwsh`) and Playwright Chromium.

```sh
npm ci
npx playwright install chromium
npm test
git diff --check
```

Load the repository’s `extension/` folder directly for manual testing in a separate browser profile. Automated tests use isolated fixtures. Run `npm run test:node` or `npm run test:browser` while iterating. Document any live-site checks separately. Never attach a personal browser profile to a test run.

- Keep changes scoped to ChatGPT and preserve existing data, settings and message contracts. See [maintenance rules](AGENTS.md) and the [compatibility guide](docs/maintenance/chatgpt-compatibility-runbook.md).
- Add a focused regression test. For changes to generic navigation or storage, record the sibling-project assessment required by the maintenance rules.
- Keep the two READMEs in sync. Update [privacy disclosures](PRIVACY.md) when changing data access and [release notes](CHANGELOG.md) when behavior changes.
- In the pull request, describe the user problem, the change, test evidence and any unverified behavior. Do not include signing keys, exported data or packages.

## Packaging

For an accepted build, `npm run package` creates the regular ZIP and SHA-256 report under `dist/`. To sign a private CRX3 locally, pass `npm run package -- --key /absolute/path/to/key.pem`. Keep the key outside the repository and reuse it for updates.

`npm run package:store` produces a separate unsigned ZIP with localized listing metadata. See the [store checklist](docs/maintenance/chrome-web-store-readiness.md). Packaging does not publish a release or submit an extension.

## 中文

请用虚构对话复现问题，说明浏览器与扩展版本、安装方式、复现步骤、预期和实际表现。定位或版面问题请附上导航样式、长对话或分支情况、页面缩放比例及宽度设置。

Issues 公开可见。请勿提交私人对话、链接、备份、凭据或原始网络日志。安全问题请先仅请求私下沟通渠道，不要公开漏洞细节或敏感材料。

开发环境需要 Node.js 22+、PowerShell 7 和 Playwright Chromium。按上面的命令安装依赖并运行测试。在单独的浏览器资料中直接加载 `extension/`。自动化测试使用隔离页面，真实网站验收请单独记录。

提交前请阅读[维护规则](AGENTS.md)，补上对应回归测试，运行 `npm test` 和 `git diff --check`。通用导航或存储改动需记录同类项目的核对结果。用户可见变化请同步中英文指南、更新记录和相关隐私说明。请勿提交私钥、真实数据或生成包。

验收后可用 `npm run package` 生成普通 ZIP 和校验清单。商店元数据包使用 `npm run package:store`。[商店准备记录](docs/maintenance/chrome-web-store-readiness.md)说明了两种包的区别。发布版本或送审需要单独操作。
