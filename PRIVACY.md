# Message Navigator · Privacy Policy / 隐私政策

[English](#english) · [简体中文](#简体中文) · [GitHub Issues](https://github.com/leisair/chatgpt-message-nav/issues)

## English

**Effective December 13, 2026 · Version 3.3.11**

This policy covers Message Navigator · 对话导航, including its Microsoft Edge edition and the GitHub build named Message Navigator for ChatGPT. [leisair](https://github.com/leisair) maintains this independent extension. It helps you navigate, annotate and reread ChatGPT conversations. There is no separate account, developer-operated chat server, advertising or analytics service.

### What the extension reads and why

- **Building the directory.** Page scripts run on `https://chatgpt.com/*` and `https://chat.openai.com/*`. They read the conversation page, its active branch, message text, identifiers, title and URL. A page script wraps the site's fetch function and reads copies of matching conversation responses. For paginated chats, it may automatically request the full current branch from the same ChatGPT origin, including **before you click a marker**. It can also use the site's history loader while locating a message.
- **Using your existing session.** These requests use HTTPS and can reuse the site's existing request options, including session authorization. The extension does not ask for your password, save session credentials to its library or forward them to the developer. ChatGPT handles requests under its own [privacy policy](https://openai.com/policies/privacy-policy/).
- **Reading and annotating.** Local scripts use question summaries, message positions, selections, clicks and scrolling to show previews, navigate, restore a reading position and place highlights. The page and extension exchange navigation information, including IDs and question summaries, through page events. Scripts running on that page may observe these events. A limited in-memory diagnostic buffer can include IDs, positions, timing and navigation results. The extension does not send a diagnostic feed to the developer.
- **Opening saved items.** The extension checks whether the current tab can show the saved item. Otherwise, it opens the saved ChatGPT page in a new tab and tries to locate the passage. It does not request access to your general browsing history.

### Storage and retention

| Location | Data and lifetime |
| --- | --- |
| Page memory | The index, navigation state and diagnostics are temporary. Closing or reloading the page ends that page session. The extension does not maintain a permanent archive of every conversation. |
| ChatGPT site storage | Per-conversation star IDs and highlight records, including selected text, nearby text, offsets, color, IDs and time, persist in the site's local storage. Other scripts on that origin can read this storage. |
| Extension storage in your browser profile | Preferences and a searchable library persist across restarts. Entries can include question summaries, highlighted text and its context, source titles and URLs, IDs, positions, colors and timestamps. Removal identifiers can remain to reconcile deletions with the original chat. The extension does not sync this library to other devices. |
| Temporary extension session storage | When a new tab is needed, the pending saved item is kept until it is matched, the tab closes or the browser session ends. |
| Clipboard and downloaded files | Copying writes to the system clipboard. JSON backup and Markdown export include the entire library, even if filtered. JSON includes the context needed to restore highlights. Files and clipboard copies remain under your control. Import reads the JSON file you choose locally. |

Saved data is tied to the browser profile, site origin and extension installation, **not separated by ChatGPT account**. Someone using the same profile may see earlier saves. Use separate profiles on shared devices. The extension does not add encryption to saved text, backups or exports. Treat them as private.

### Your controls

1. Review and remove entries in 收藏库 (Library). You can also unstar a question or erase a highlight in its original chat. Deletions can be applied when that chat is next opened. Deleting a chat in ChatGPT does not reliably remove local saves. Older marks can exist only in site storage.
2. To stop the page scripts, disable or remove the extension in the browser and reload or close existing ChatGPT tabs. The popup's main switch pauses the interface and keeps preferences. It does not unload the page bridge, which can still process conversation responses. Opening a saved item can start a lookup while the rail is hidden.
3. To clear persistent data, remove the extension to clear its local data and clear site data for each ChatGPT origin you used. Clearing site data may sign you out and remove unrelated site preferences. Removing only one copy can leave the other copy in place. Delete exported files and clear clipboard history separately.

### Sharing, limited use and support

The extension sends no conversation content or saved library to the maintainer. User data is used only for the functions described here. It is not sold or used for advertising, profiling, credit decisions or lending. Message Navigator's use and transfer of user data adheres to the [Chrome Web Store User Data Policy, including its Limited Use requirements](https://developer.chrome.com/docs/webstore/program-policies/limited-use).

For questions or requests, open a [GitHub issue](https://github.com/leisair/chatgpt-message-nav/issues). Issues are public. Use a fictional example and never post private conversations, chat links, backups, cookies or tokens. Visiting GitHub or posting a report is subject to [GitHub's privacy statement](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement). The maintainer cannot retrieve or remotely erase records stored in your browser. Changes to this policy will be published on this page with a new effective date.

## 简体中文

**生效日期为 2026 年 12 月 13 日，适用版本为 3.3.11。**

本政策适用于独立扩展 Message Navigator · 对话导航，包括 Microsoft Edge 版和 GitHub 上名为 Message Navigator for ChatGPT 的版本。维护者为 [leisair](https://github.com/leisair)。扩展用于在 ChatGPT 对话中定位问题、标注和重读内容，无需另设账号。开发者没有用于接收对话的服务器，扩展不接入广告或分析服务。

### 会读取什么

- **生成目录**。页面脚本在 `https://chatgpt.com/*` 和 `https://chat.openai.com/*` 上运行，读取对话页面、当前分支、消息文字、标识、标题和网址。页面桥接脚本会包装网站的 fetch 函数，读取匹配的对话响应副本。遇到分页时，即使**还没点击跳转**，也可能自动从同一 ChatGPT 网站补读当前分支的历史消息。定位时还可能调用网站的历史加载功能。
- **沿用登录状态**。相关请求通过 HTTPS 发往 ChatGPT，可复用网站原有请求选项，包括会话授权信息。扩展不会索取账号密码、把凭据存入收藏库或将凭据发给开发者。ChatGPT 按其[隐私政策](https://openai.com/policies/privacy-policy/)处理这些请求。
- **导航与标注**。本地脚本使用问题摘要、消息位置、选区、点击和滚动来显示预览、定位、返回阅读位置和放置高亮。页面和扩展通过页面事件传递标识、问题摘要等信息，同页脚本可能观察到这些事件。内存中保留有限的定位诊断记录，可能包括标识、位置、耗时和结果，扩展不向开发者上传诊断流。
- **回到收藏来源**。扩展先尝试在当前标签页定位，必要时新开标签页访问收藏的 ChatGPT 链接。扩展不申请读取整个浏览历史的权限。

### 存储位置和期限

| 位置 | 数据及保留方式 |
| --- | --- |
| 页面内存 | 目录、定位状态和诊断记录临时保留，关闭或刷新页面即结束该页会话。扩展不永久归档全部对话。 |
| ChatGPT 网站本地存储 | 按对话保存星标标识和高亮记录。高亮含选中原文、相邻文字、位置、颜色、标识和时间。同一网站来源下的其他脚本也可读取该存储。 |
| 浏览器资料中的扩展本地存储 | 长期保存偏好和可搜索的收藏库，可包含问题摘要、高亮及上下文、来源标题和链接、标识、位置、颜色和时间。删除后可能保留用于同步移除操作的标识。扩展不跨设备同步收藏库。 |
| 扩展会话存储 | 另开标签页时临时保存待定位记录，匹配成功、标签页关闭或浏览器会话结束后清除。 |
| 剪贴板和下载文件 | 点复制会写入系统剪贴板。JSON 备份和 Markdown 导出都涵盖整个收藏库，包括筛选后未显示的记录。JSON 还含恢复高亮所需的上下文。导入只在本地读取你选定的 JSON 文件。 |

数据与浏览器资料、网站来源和扩展安装实例有关，**不会按 ChatGPT 账号隔离**。多人共用同一份浏览器资料时，可能看到之前的收藏。建议使用独立浏览器资料。扩展没有对保存的文字和导出文件额外加密，请妥善保管。

### 如何管理和删除

1. 在「收藏库」查看和移除记录，也可在原对话取消星标、擦除高亮。移除操作可能在再次打开对应对话时才应用。删除 ChatGPT 对话后，本地记录可能仍然存在。部分旧版标记仅存在网站存储中。
2. 如需停止页面脚本，请在浏览器中禁用或卸载扩展，并刷新或关闭已打开的 ChatGPT 标签页。弹窗总开关暂停界面并保留设置，页面桥接脚本仍可能处理对话响应。主动打开收藏时，即使导航轴已隐藏也可能启动定位。
3. 如需清除持久数据，请卸载扩展以清除扩展本地数据，并清除用过的各 ChatGPT 网站来源的站点数据。后者可能导致退出登录并清除其他网站偏好。只清除其中一处可能留下另一处副本。已导出的文件和剪贴板历史需另行清理。

### 使用范围与联系

扩展不会向维护者发送对话或收藏库。用户数据仅用于上述功能，不出售，不用于广告、用户画像、信用评估或借贷。Message Navigator 对用户数据的使用和传输遵循 [Chrome 网上应用店用户数据政策中的有限使用要求](https://developer.chrome.com/docs/webstore/program-policies/limited-use)。

隐私问题或请求请通过 [GitHub Issues](https://github.com/leisair/chatgpt-message-nav/issues) 联系。这里公开可见，请用虚构示例说明问题，切勿上传私人对话、对话链接、备份、Cookie 或令牌。访问 GitHub 或提交反馈适用 [GitHub 隐私声明](https://docs.github.com/en/site-policy/privacy-policies/github-general-privacy-statement)。维护者无法获取或远程删除你浏览器内的本地记录。政策变更将在此页公布并更新生效日期。
