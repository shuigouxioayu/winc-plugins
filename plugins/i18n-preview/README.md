# i18n Preview

English · [简体中文](README.zh-CN.md)

Winc plugin that shows translations for i18n calls such as `strings('key')`, `t('key')`, `$t('key')` and `i18n.t('key')` directly in the editor.

It adds an inline hint after each recognized call, shows every language translation on hover, and proxies `typescript-language-server` so TypeScript completion, hover and diagnostics keep working.

## Features

- **Inline translation hints**: appends `→ 共 {{count}} 项` after recognized translation calls
- **Multi-language hover**: hover a call or its hint to see translations for all JSON files in the i18n directory
- **Configurable function names**: recognize `strings`, `t`, `$t`, `i18n.t`, `translate`, or any names your project uses
- **Configurable i18n directory**: default `res/languages/translation`, relative to the workspace folder or absolute
- **Preview language**: any language file name such as `zh`, `zh-CN`, `en`, `en-US` or `ja`
- **Missing translation fallback**: falls back to `zh`, then `en`, and marks `[ja missing, fallback zh]`
- **TypeScript preserved**: proxies `typescript-language-server` and merges hover and inlay hints
- **TypeScript server recovery**: restarts the TypeScript server if it exits unexpectedly and replays open documents
- **Local only**: reads translation JSON files and starts local processes; no network requests, no file writes

## Requirements

- Winc `0.3.1030` or later
- Node.js available on `PATH`
- Winc's **Language Servers** module enabled:
  - Open **Settings → Language Servers** and turn on **Language Servers**
  - To start servers automatically when opening a project, also turn on **Start Language Servers for All Projects**; otherwise click the start prompt for the workspace
- For TypeScript features, a `typescript-language-server` must be available:
  - Winc's language server installer (`npm install -g typescript-language-server`), or
  - a project dependency in `node_modules`, or
  - `typescript-language-server` on `PATH`

  The proxy looks for a project-local server first and then `PATH`. If none is found, i18n hints and hover still work, but TypeScript features are unavailable because this plugin's server is the language server for `typescript`, `tsx` and `javascript`.

## Install

1. Open **Settings → Plugins → Get Plugins** and install **i18n Preview** (`shuigouxioayu.i18n-preview`)
2. Enable the plugin and allow the `node` process permission
3. Make sure the Winc Language Servers module is enabled (see Requirements)
4. Open a `.ts`, `.tsx`, `.js` or `.jsx` file using `strings(...)`, `$t(...)`, `i18n.t(...)`, etc.

Example:

```ts
return strings('item_count', { count });
// editor shows: → 共 {{count}} 项
```

## Settings

| Key | Default | Description |
| --- | --- | --- |
| `i18nDir` | `res/languages/translation` | Directory containing `zh.json`, `en.json`, etc. Relative paths resolve against the workspace folder |
| `functionNames` | `strings, t, $t, i18n.t` | Comma-separated call names to preview. Dotted names are supported, and suffix matching also matches `this.$t` when `$t` is configured or `i18n.t` when `t` is configured |
| `previewLanguage` | `zh` | Any language file name shown in inline hints, for example `zh`, `zh-CN`, `en-US` or `ja` |
| `tsServer` | `auto` | TypeScript server command behind the proxy. `auto` tries the workspace, then `PATH`; `none` disables the TypeScript proxy |

Changing `previewLanguage`, `i18nDir` or `functionNames` restarts the plugin language server automatically.

## Recognized calls

Configured names match calls with string keys:

```ts
strings('item_count')
strings("item_count", { count })
$t('item_count')
i18n.t('item_count', { count: 3 })
this.$t('item_count')
```

Notes:

- Calls inside strings, template literals and comments are ignored.
- Keys must be string literals; template literal keys with interpolation and dynamic keys are not previewed.
- Literal params such as `{ count: 3 }` are interpolated in the preview. Shorthand params such as `{ count }` keep `{{count}}` as a template because the runtime value is unknown.
- Both flat JSON (`"key": "text"`) and nested JSON (flattened with dots, e.g. `"section.key"`) are supported.

## Limitations

- The original `strings(...)` source is kept; hints are appended inlay hints, not visual replacements of source text.
- Hover and inline hints cover `typescript`, `tsx` and `javascript` documents.
- If manual LSP commands are configured in Winc for these languages, Winc uses those manual commands instead of this plugin's language server.
- The plugin registers its language server process under the program name `node`. Server-level settings written in Winc's `lsp.servers` for `typescript-language-server` do not automatically apply to this plugin. Use the `tsServer` setting to choose or customize the backend command instead.
- If the TypeScript server exits unexpectedly, the plugin restarts it with backoff, reinitializes it and replays open documents. The restart counter resets only after the server has run stably for 10 seconds, and after repeated failures the plugin exits so Winc can restart the language server.

## Development

This repository follows the Winc Registry layout: the installable plugin lives in `plugins/i18n-preview/`.

```sh
npm install
npm run build
npm test
winc plugin check plugins/i18n-preview
```

- `lsp.js` is the language server source (Node.js, CommonJS).
- `plugin.template.json` is the readable manifest source.
- `npm run build` embeds the compressed `lsp.js` into `plugins/i18n-preview/plugin.json` so the plugin is self-contained when installed from the Winc Registry.
- `npm test` covers Chinese, English, missing-language fallback, configurable function names, the generated inline manifest and the TypeScript server proxy.

## License

MIT. See [LICENSE](LICENSE).
