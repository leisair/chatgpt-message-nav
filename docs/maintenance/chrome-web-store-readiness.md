# Chrome Web Store 准备记录

核对日期：2026-11-05。此记录区分图标配置完成与完整上架准备，不代表商店审核或真实网站验收通过。

## 已完成的图标配置

采用用户提供的 Carved Spine 绿色连续渐变图标，PNG 原样接入。

| 场景 | 配置或文件 |
| --- | --- |
| 扩展页面、管理列表、安装及商店图标 | `extension/manifest.json` → `icons`：16、32、48、128 |
| 浏览器工具栏及扩展菜单 | `action.default_icon`：16、32、48，供 Chrome 按显示缩放选择 |
| 弹窗作为独立页面打开时的 favicon | `extension/popup.html`：16、32 PNG |
| 商店后台的 128×128 图标上传文件 | `extension/icons/icon128.png` |
| 设计源文件及大尺寸素材 | `assets/branding/carved-spine-green/`，不进入扩展运行目录 |

各 PNG 的画布尺寸与文件名一致，使用 RGBA 透明背景。图形为狭长的不规则轮廓，保留用户提供的留白；不套用针对正方形图标的 96×96 主体模板。官方图像指南允许根据不规则图形的视觉重量调整占比，最终以实际展示检查为准。

配置采用 Manifest V3；现有名称为 `Message Navigator for ChatGPT`，摘要在 132 字符以内。现有权限为 `storage`，内容脚本仅匹配 `chatgpt.com`、`chat.openai.com`。图标接入不增加权限。

## 本轮校验

- 四个运行用 PNG 均可完整解码，尺寸正确，具有透明通道，且与用户提供的相应文件字节一致；归档源素材也逐一比对一致。
- 使用隔离的无头 Chrome 检查四个尺寸的图像解码，并检查 100% 显示比例下浅色、深色背景预览；未使用日常登录窗口。
- `npm test` 完整回归通过。

## 完整上架仍需完成

- 在隔离安装验收或用户授权的真实网站验收中检查：固定到工具栏后的图标、扩展管理列表、深浅主题、弹窗、消息跳转、星标及标注。单纯的文件检查不能证明这些体验已验收。
- 准备至少一张展示当前功能的 1280×800 截图，最多五张。现有 `public/preview.png` 为 2410×1472，不能直接作为符合尺寸的商店截图上传，也不能据此证明当前版本已验收。
- 商店后台填写详细介绍、语言、分类、支持入口及开发者信息；名称和简介应与实际功能一致，明确这是独立维护的第三方工具。
- 提供可公开访问且与实际行为一致的隐私政策 URL，完成单一用途、权限理由、远程代码及数据使用披露。
- 披露应准确区分：开关、阅读偏好和新增收藏的可检索内容使用 `chrome.storage.local`。原对话的星标和文字标注仍使用 ChatGPT 所在网站的 `localStorage`；扩展会读取页面中的对话内容来实现导航和标注。页面桥接代码还会处理本站已有的对话请求及分页请求，不能笼统写成“扩展不读取任何对话数据”或“完全不发生网络请求”。商店数据选项应按最终隐私政策及当前代码核对后填写。
- 可选宣传图：440×280 小图、1400×560 大图。它们与功能截图用途不同，本次图标接入未把宣传图当作必填项。
- 用户完成验收后再生成上传 ZIP，核对 `manifest.json` 位于 ZIP 根目录，检查版本号、引用文件和授权说明；排除签名私钥、浏览器资料及设计源素材。当前配置工作不包含上传或提交审核。

## 维护边界

Grok 同步结论：**not applicable**。本次仅接入 ChatGPT 扩展独立品牌资源及图标引用，没有修改通用导航交互或存储逻辑。

## 官方依据

- [Manifest icons](https://developer.chrome.com/docs/extensions/reference/manifest/icons)：PNG 图标尺寸和 SVG 限制。
- [Action API](https://developer.chrome.com/docs/extensions/reference/api/action)：工具栏 `default_icon` 及显示缩放。
- [Supplying images](https://developer.chrome.com/docs/webstore/images)：128×128 图标、透明背景、不规则图形留白及宣传图规格。
- [Complete your listing information](https://developer.chrome.com/docs/webstore/cws-dashboard-listing)：必需的商店图标和截图，以及后台展示信息。
- [Fill out the privacy fields](https://developer.chrome.com/docs/webstore/cws-dashboard-privacy)：单一用途、最小权限、数据使用和隐私政策。
