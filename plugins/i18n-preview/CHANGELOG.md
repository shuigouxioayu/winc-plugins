# Changelog

## 0.1.1

- Allow any language file name in `previewLanguage`, such as `zh-CN` or `en-US`.
- Document that server-level `lsp.servers` settings for `typescript-language-server` do not apply because the plugin language server process is registered as `node`.
- Automatically restart the TypeScript server after an unexpected exit, reinitialize it and replay open documents.
- Localize missing-translation hints and hover text for Chinese and English users.

## 0.1.0

- First release.
- Inline translation hints for configured i18n calls such as `strings('key')`, `t('key')`, `$t('key')` and `i18n.t('key')`.
- Multi-language hover details and missing-translation fallback.
- Settings for i18n directory, function names and preview language.
- TypeScript language server proxy that preserves completion, hover and diagnostics while merging inline hints.
- Self-contained declarative plugin with the language server embedded in `plugin.json`.
