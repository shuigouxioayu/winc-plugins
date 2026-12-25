'use strict';

const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const root = path.resolve(__dirname, '..');
const templatePath = path.join(root, 'plugin.template.json');
const lspPath = path.join(root, 'lsp.js');
const outPath = path.join(root, 'plugins', 'i18n-preview', 'plugin.json');

const source = fs.readFileSync(lspPath, 'utf8');
if (source.includes('$' + '{')) {
  throw new Error('lsp.js must not contain template placeholders like ${...} because Winc expands them in plugin commands');
}

const packed = zlib.gzipSync(Buffer.from(source, 'utf8'), { level: 9 }).toString('base64');
const wrapper =
  "eval(require('zlib').gunzipSync(Buffer.from('" + packed + "','base64')).toString())";

const sizeLimit = 24000;
if (wrapper.length > sizeLimit) {
  throw new Error('inline LSP script is too large for a Windows command line: ' + wrapper.length);
}

const manifest = JSON.parse(fs.readFileSync(templatePath, 'utf8'));
for (const server of manifest.contributes.languageServers) {
  server.args = [
    '-e',
    wrapper,
    '--',
    '--i18n-dir',
    '${setting:i18nDir}',
    '--lang',
    '${setting:previewLanguage}',
    '--functions',
    '${setting:functionNames}',
    '--ts',
    '${setting:tsServer}'
  ];
}

fs.writeFileSync(outPath, JSON.stringify(manifest, null, 2) + '\n', 'utf8');
console.log('generated plugin.json; wrapper chars:', wrapper.length);
