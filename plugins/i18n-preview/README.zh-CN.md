# i18n 预览

[English](README.md) · 简体中文

Winc 插件：在编辑器中直接显示 i18n 调用的译文，支持 `strings('key')`、`t('key')`、`$t('key')`、`i18n.t('key')` 等常见写法。

插件会在每个识别到的调用后追加内联提示，鼠标悬停可查看该 key 在所有语言文件中的译文，并代理 `typescript-language-server` 以保留 TypeScript 补全、悬停和诊断功能。

## 功能

- **内联译文提示**：在识别的翻译调用后追加 `→ 共 {{count}} 项`
- **多语言悬停**：鼠标悬停在调用或提示上，显示 i18n 目录中所有语言的译文
- **函数名可配置**：支持 `strings`、`t`、`$t`、`i18n.t`、`translate` 等项目实际使用的函数名
- **i18n 目录可配置**：默认 `res/languages/translation`，支持相对工作区目录或绝对路径
- **预览语言**：可填写任意语言文件名，例如 `zh`、`zh-CN`、`en`、`en-US`、`ja`
- **缺失回退**：当前语言缺失时依次回退到 `zh`、`en`，并标注 `[ja 缺失，回退 zh]`
- **保留 TypeScript 功能**：代理 `typescript-language-server`，合并悬停与内联提示
- **TypeScript 服务器恢复**：TS 服务器异常退出时自动重启并重放已打开文档
- **纯本地运行**：只读取翻译 JSON 文件并启动本机进程，不访问网络、不写文件

## 使用前提

- Winc `0.3.1030` 或更高版本
- `PATH` 中有 Node.js
- 已开启 Winc 的 **语言服务器** 模块：
  - 打开 **设置 → 语言服务器**，开启 **「语言服务器」**
  - 希望打开项目时自动启动，再开启 **「启动所有项目的语言服务器」**；否则打开工作区后点击启动提示
- 如需保留 TypeScript 功能，需要本机可找到 `typescript-language-server`：
  - 使用 Winc 的语言服务器安装功能（`npm install -g typescript-language-server`），或
  - 项目 `node_modules` 中已安装，或
  - `PATH` 中存在 `typescript-language-server`

  代理会优先使用项目内的服务器，其次查找 `PATH`。如果完全没有安装，内联译文和悬停仍可正常使用，但 TypeScript 功能不可用，因为本插件的服务器接管了 `typescript`、`tsx`、`javascript` 的主语言服务器。

## 安装

1. 打开 **设置 → 插件 → 获取插件**，安装 **i18n 预览**（`shuigouxioayu.i18n-preview`）
2. 启用插件并允许 `node` 进程权限
3. 确认 Winc 的「语言服务器」模块已开启（见使用前提）
4. 打开使用了 `strings(...)`、`$t(...)`、`i18n.t(...)` 等调用的 `.ts`、`.tsx`、`.js`、`.jsx` 文件

示例：

```ts
return strings('item_count', { count });
// 编辑器显示：→ 共 {{count}} 项
```

## 设置

| 设置键 | 默认值 | 说明 |
| --- | --- | --- |
| `i18nDir` | `res/languages/translation` | 存放 `zh.json`、`en.json` 等语言文件的目录；相对路径按工作区目录解析 |
| `functionNames` | `strings, t, $t, i18n.t` | 需要识别的翻译函数名，逗号分隔；支持带点名称，并兼容后缀匹配（配置 `$t` 可匹配 `this.$t`，配置 `t` 可匹配 `i18n.t`） |
| `previewLanguage` | `zh` | 内联提示显示的语言文件名，可填任意名称，例如 `zh`、`zh-CN`、`en-US`、`ja` |
| `tsServer` | `auto` | 代理后端的 TypeScript 服务器命令；`auto` 先找项目再找 `PATH`，填 `none` 可关闭 TS 代理 |

修改 `previewLanguage`、`i18nDir` 或 `functionNames` 后，Winc 会自动重启插件的语言服务器，提示随之更新。

## 支持的调用

配置的函数名会匹配带字符串 key 的调用：

```ts
strings('item_count')
strings("item_count", { count })
$t('item_count')
i18n.t('item_count', { count: 3 })
this.$t('item_count')
```

说明：

- 字符串、模板字面量和注释中的内容不会被误识别。
- key 必须是字符串字面量；带插值的模板字符串和动态 key 不会预览。
- 参数是字面量（如 `{ count: 3 }`）时会在预览中代入；`{ count }` 这类变量会保留 `{{count}}` 模板。
- 支持扁平 JSON（`"key": "text"`）和嵌套 JSON（按点号展平为 `"section.key"`）。

## 限制

- 原文 `strings(...)` 会保留，插件只追加内联提示，不会视觉替换源码文本。
- 悬停和内联提示支持 `typescript`、`tsx`、`javascript` 文档。
- 如果 Winc 中为这些语言手动配置了 LSP 命令，Winc 会优先使用手动配置，本插件的语言服务器不会生效。
- 本插件的语言服务器进程由 `node` 启动，在 Winc 的 `lsp.servers` 中针对 `typescript-language-server` 编写的服务器级设置不会自动应用到本插件；请通过插件的 `tsServer` 设置选择或自定义后端命令。
- TypeScript 服务器异常退出时，插件会按退避策略自动重启、重新初始化并重放已打开文档；重启计数仅在该服务器稳定运行 10 秒后清零，连续失败达到上限后退出插件进程，由 Winc 重启语言服务器。

## 开发

仓库遵循 Winc Registry 目录布局，可安装插件位于 `plugins/i18n-preview/`。

```sh
npm install
npm run build
npm test
winc plugin check plugins/i18n-preview
```

- `lsp.js`：语言服务器源码（Node.js CommonJS）
- `plugin.template.json`：可读的清单模板
- `npm run build`：把 `lsp.js` 压缩后内嵌到 `plugins/i18n-preview/plugin.json`，保证从 Winc 插件市场安装后无需额外脚本路径即可运行
- `npm test`：覆盖中文、英文、缺失语言回退、可配置函数名、内嵌清单调用和 TypeScript 代理

## 许可证

MIT，见 [LICENSE](LICENSE)。
