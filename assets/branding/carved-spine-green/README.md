# Carved Spine · 绿色品牌图标

2026-11-05 接入用户提供的 `carved-spine-green-fixed` 图标。使用连续绿色渐变版本，保持原三段轮廓及两道切口。

## 文件用途

| 文件 | 用途 |
| --- | --- |
| `icon.svg` | 可编辑的连续渐变源文件 |
| `icon-solid.svg` | 纯绿色备选源文件 |
| `icon256.png`、`icon512.png` | 大尺寸品牌素材，供后续设计使用 |
| [`extension/icons/`](../../../extension/icons/) 下的 16、32、48、128 PNG | 已接入扩展的正式图标 |

PNG 和 SVG 均原样复制自用户提供的文件，没有重新生成或改变配色。纯色源文件保留作备选，当前扩展使用渐变版本。

## 更新约定

1. 以 SVG 源文件为设计依据，保留透明背景和三段切口；维护 PNG 时使用相应尺寸的导出文件。
2. 同时更新 `extension/icons/icon16.png`、`icon32.png`、`icon48.png`、`icon128.png`。
3. 检查 `extension/manifest.json` 的 `icons`、`action.default_icon` 和弹窗 favicon 引用。
4. 检查 16、32、48、128 像素在浅色及深色背景下的实际显示效果。
5. Chrome 的 manifest 图标使用 PNG；SVG 源文件、大尺寸设计素材留在本目录，位于扩展打包目录之外。

Chrome 商店图标直接使用 [`extension/icons/icon128.png`](../../../extension/icons/icon128.png)。完整上架准备见[商店准备记录](../../../docs/maintenance/chrome-web-store-readiness.md)。
