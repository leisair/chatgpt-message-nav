# 商店发布准备 · Message Navigator 3.3.11

核对日期为 2026 年 12 月 13 日。此页用于维护者复核。GitHub Release 与商店审核分别进行，准备上传包不代表已通过审核或已上架。

## 构建和复核

| 用途 | 命令 | ZIP 根目录中的名称 |
| --- | --- | --- |
| [GitHub v3.3.11](https://github.com/leisair/chatgpt-message-nav/releases/tag/v3.3.11) | `npm run package` | Message Navigator for ChatGPT |
| 商店候选包 | `npm run package:store` | Message Navigator · 对话导航，通过 `_locales` 解析 |

商店命令生成 `dist/message-navigator-store-3.3.11.zip` 和校验报告。清单的默认语言为 `zh_CN`，中英文名称相同，简介分别提供。实际弹窗、目录和设置仍为简体中文。与普通构建相比，只调整名称、简介、工具栏提示、默认语言和主页，并加上两个语言文件。用户标记、存储、功能和访问范围不变。不得把签名密钥、CRX、整套上架材料或仓库源码 ZIP 上传为扩展包。

```sh
npm ci
npx playwright install chromium
npm test
git diff --check
npm run package:store
```

将生成的 ZIP 展开到新的临时目录，运行 `node scripts/check-store-build.mjs <解压目录>`。校验脚本比较清单、语言、全部文件名和运行文件内容。CI 还独立检查两种 ZIP 的完整性。校验报告的 SHA-256 对应本次实际构建，检出时的换行符转换可能影响摘要。

## 展示信息

- [项目主页](https://github.com/leisair/chatgpt-message-nav)、[公开支持](https://github.com/leisair/chatgpt-message-nav/issues)、[隐私政策](https://github.com/leisair/chatgpt-message-nav/blob/maintain/main/PRIVACY.md)必须可在未登录时访问。请勿在公开反馈中收集对话、备份或登录凭据。
- 分类建议为工作流程与规划或生产力，按各商店的可选项核对。简介和详情须说明实际中文界面、仅支持 ChatGPT 网页以及数据处理范围。不得暗示与 OpenAI 存在官方合作。
- [图标源文件](../../assets/branding/carved-spine-green/)保留原有外形。Chrome 上传 [128 × 128 PNG](../../extension/icons/icon128.png)，Edge 建议 300 × 300。中英文各准备五张 1280 × 800 功能截图，另备 440 × 280 和 1400 × 560 的无文字宣传图。
- 使用隔离页面中的虚构聊天演示。界面必须与候选包相符。商店视频字段接受 YouTube 链接，[仓库中的 MP4](../media/README.md)单独保留，没有合适的公开视频链接时留空。

## 数据和权限

| 申报项 | 对应行为 |
| --- | --- |
| 单一用途 | 帮助用户在 ChatGPT 长对话中查找、标记和重读内容。 |
| `storage` | 在浏览器资料中保存设置和收藏，用会话存储传递新标签页的待定位条目。 |
| 网站访问 | 两组内容脚本都只匹配 `https://chatgpt.com/*` 和 `https://chat.openai.com/*`。用于呈现导航、定位、标注和调整版面。 |
| 历史消息 | [页面桥接](../../extension/fiber-bridge-chatgpt.js)会读取本站对话响应副本，分页时可能在点击前复用当前会话向同一网站请求完整分支。关闭弹窗总开关不等于卸载该脚本。 |
| 本地记录 | [收藏库](../../extension/saved-library.js)含文字、上下文、标题、链接和标识。原对话的星标与高亮仍使用站点存储。导出文件由用户管理。 |
| 远程代码 | 运行脚本来自包内。读取 ChatGPT 返回的对话数据，不从服务端下载或执行代码。 |

## 送审前仍须确认

1. 核对两家商店当前的数据分类、同意要求和安全处理规则。不得把本地处理填成不接触用户数据。特别注意网站内容、通信内容、保存的来源、页面交互和已有会话的使用。
2. **隐私风险**。当前版本没有单独的首次授权流程，站点存储和扩展本地存储中的原文也没有应用层加密。同一浏览器资料中的账号可能看到同一份收藏。根据[用户数据 FAQ 第 9 问](https://developer.chrome.com/docs/webstore/program-policies/user-data-faq)和 [Edge 数据安全政策](https://learn.microsoft.com/en-us/legal/microsoft-edge/extensions/developer-policies)，在确认适用要求和实际保护措施之前，先不要作合规承诺或送审。需要改变存储或授权流程时，单独设计迁移并重新验收。
3. 在干净的浏览器资料中验收实际站点、升级、跨对话跳转、删除、备份恢复、表格滚动、深浅主题和禁用行为。模拟页面测试不能替代实际网站或商店安装验收。
4. 由发布者核对身份、邮箱可见范围、地区、分发方式、商家声明和审核员说明，确认商店中没有冲突的版本号。无需为公开支持列出个人邮箱。不要向审核员提供私人账号凭据。

仅修改文档、商店清单和构建检查。Grok 同步结论为 **not applicable**，没有改变通用导航交互或存储逻辑。

## 官方参考

- Chrome 的[商品信息](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)、[图像规范](https://developer.chrome.com/docs/webstore/images)、[隐私字段](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)、[有限使用](https://developer.chrome.com/docs/webstore/program-policies/limited-use)和[发布流程](https://developer.chrome.com/docs/webstore/publish/)。
- Microsoft Edge 的[开发者注册](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/create-dev-account)、[提交步骤与展示素材](https://learn.microsoft.com/en-us/microsoft-edge/extensions/publish/publish-extension)和[开发者政策](https://learn.microsoft.com/en-us/legal/microsoft-edge/extensions/developer-policies)。
