# Winc Plugins

Winc plugins maintained by [shuigouxioayu](https://github.com/shuigouxioayu).

| Plugin | ID | Description |
| --- | --- | --- |
| [i18n Preview](plugins/i18n-preview/) | `shuigouxioayu.i18n-preview` | Inline translation hints and multi-language hover for i18n calls such as `strings('key')`, `t('key')`, `$t('key')` and `i18n.t('key')`, with a TypeScript language server proxy |
| [React Native Snippets](plugins/react-native/) | `shuigouxioayu.react-native` | React Native code snippets for components, screens, lists, inputs, modals, styles, Platform, Alert, Linking and common hooks |

Each plugin is self-contained under `plugins/<directory>/` and follows the Winc Registry layout.

## Repository layout

```text
plugins/
├── i18n-preview/
│   ├── plugin.json
│   ├── README.md
│   ├── README.zh-CN.md
│   ├── CHANGELOG.md
│   ├── LICENSE
│   └── locales/
└── react-native/
    ├── plugin.json
    ├── README.md
    ├── README.zh-CN.md
    ├── CHANGELOG.md
    ├── LICENSE
    ├── locales/
    └── snippets/
```

The repository root contains development files for the `i18n-preview` plugin (`lsp.js`, `plugin.template.json`, `scripts/build-plugin.js`, `test/`). They are not part of the installed plugin package.

## Development

```sh
npm install
npm run build
npm test
winc plugin check plugins/i18n-preview
winc plugin check plugins/react-native
```

`npm run build` regenerates `plugins/i18n-preview/plugin.json` with the compressed language server embedded. The React Native snippets plugin is declarative and needs no build step.

## License

Each plugin is licensed under MIT. See the `LICENSE` file in each plugin directory.
