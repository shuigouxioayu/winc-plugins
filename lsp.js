#!/usr/bin/env node
'use strict';

const fs = require('fs');
const path = require('path');
const os = require('os');
const cp = require('child_process');
const { fileURLToPath } = require('url');

const VERSION = '0.1.2';

function parseFunctionNames(value) {
  const names = String(value || '')
    .split(/[,;]+/)
    .map((name) => name.trim().replace(/\($/, '').trim())
    .filter(Boolean);
  if (names.length === 0) return ['strings', 't', '$t', 'i18n.t'];
  return Array.from(new Set(names));
}

function parseArgs(argv) {
  const out = {
    i18nDir: 'res/languages/translation',
    previewLanguage: 'zh',
    functionNames: 'strings, t, $t, i18n.t',
    tsServer: 'auto'
  };
  for (let i = 1; i < argv.length; i++) {
    const arg = argv[i];
    const next = () => (i + 1 < argv.length ? argv[++i] : '');
    if (arg === '--i18n-dir') out.i18nDir = next();
    else if (arg === '--lang') out.previewLanguage = next();
    else if (arg === '--functions') out.functionNames = next();
    else if (arg === '--ts') out.tsServer = next();
  }
  out.i18nDir = (out.i18nDir || '').trim() || 'res/languages/translation';
  out.previewLanguage = (out.previewLanguage || '').trim() || 'zh';
  out.tsServer = (out.tsServer || '').trim() || 'auto';
  return out;
}

const config = parseArgs(process.argv);
config.functionNames = parseFunctionNames(config.functionNames);
const debugEnabled = !!process.env.WINC_I18N_DEBUG;

function debug(...args) {
  if (!debugEnabled) return;
  try {
    process.stderr.write('[winc-i18n-preview] ' + args.map((a) => String(a)).join(' ') + '\n');
  } catch (_) {
    // ignore
  }
}

function idKey(id) {
  return typeof id + ':' + String(id);
}

function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n');
  process.stdout.write(body);
}

class MessageReader {
  constructor(onMessage) {
    this.onMessage = onMessage;
    this.buffer = Buffer.alloc(0);
  }

  feed(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const headerEnd = this.buffer.indexOf('\r\n\r\n');
      if (headerEnd < 0) return;
      const header = this.buffer.slice(0, headerEnd).toString('ascii');
      const match = /(?:^|\r\n)content-length\s*:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.slice(headerEnd + 4);
        continue;
      }
      const length = parseInt(match[1], 10);
      const start = headerEnd + 4;
      if (this.buffer.length < start + length) return;
      const body = this.buffer.slice(start, start + length).toString('utf8');
      this.buffer = this.buffer.slice(start + length);
      let message;
      try {
        message = JSON.parse(body);
      } catch (error) {
        debug('invalid json from peer:', error.message);
        continue;
      }
      this.onMessage(message);
    }
  }
}

const workspaceFolders = [];
let rootPath = '';
const docs = new Map();
const pending = new Map();
const queuedRequests = [];

const MAX_TS_RESTARTS = 3;
const TS_RESTART_DELAYS = [500, 1000, 2000];
const TS_STABLE_RESET_MS = 10000;

let child = null;
let childReady = false;
let childWasReady = false;
let shuttingDown = false;
let lastChildInitializeParams = null;
let restartTimer = null;
let stableTimer = null;
let restartInFlight = false;
let restartAttempts = 0;
let internalRequestSequence = 0;

let clientLocale = detectSystemLocale();

function detectSystemLocale() {
  const envLocale = process.env.WINC_I18N_LOCALE || process.env.LC_ALL || process.env.LC_CTYPE || process.env.LANG;
  if (envLocale) return envLocale;
  try {
    return Intl.DateTimeFormat().resolvedOptions().locale || '';
  } catch (_) {
    return '';
  }
}

function useChineseMessages() {
  return /^zh(?:-|_|$)/i.test(String(clientLocale || ''));
}

function missingText() {
  return useChineseMessages() ? '（缺失）' : '(missing)';
}

function fallbackSuffix(lang, fallbackLang) {
  if (useChineseMessages()) {
    return ' [' + lang + ' 缺失，回退 ' + fallbackLang + ']';
  }
  return ' [' + lang + ' missing, fallback ' + fallbackLang + ']';
}

function previewPrefix(lang) {
  return useChineseMessages() ? '预览（' + lang + '）：' : 'Preview (' + lang + '): ';
}

function updateWorkspace(params) {
  workspaceFolders.length = 0;
  rootPath = '';
  if (params && Array.isArray(params.workspaceFolders)) {
    for (const folder of params.workspaceFolders) {
      if (!folder || typeof folder.uri !== 'string') continue;
      const fsPath = uriToPath(folder.uri);
      workspaceFolders.push({ uri: folder.uri, path: fsPath || '' });
      if (!rootPath && fsPath) rootPath = fsPath;
    }
  }
  if (params && typeof params.rootUri === 'string' && params.rootUri) {
    const fsPath = uriToPath(params.rootUri);
    if (fsPath && !rootPath) rootPath = fsPath;
    if (fsPath && workspaceFolders.length === 0) {
      workspaceFolders.push({ uri: params.rootUri, path: fsPath });
    }
  }
  if (params && typeof params.rootPath === 'string' && params.rootPath) {
    if (!rootPath) rootPath = params.rootPath;
    if (workspaceFolders.length === 0) {
      workspaceFolders.push({ uri: '', path: params.rootPath });
    }
  }
  debug('workspace root:', rootPath || '(none)');
}

function uriToPath(uri) {
  if (!uri || typeof uri !== 'string') return '';
  if (uri.startsWith('file://')) {
    try {
      return fileURLToPath(uri);
    } catch (_) {
      return '';
    }
  }
  try {
    return decodeURIComponent(uri);
  } catch (_) {
    return uri;
  }
}

function isPathInside(filePath, folderPath) {
  if (!filePath || !folderPath) return false;
  const a = path.resolve(filePath).toLowerCase();
  const b = path.resolve(folderPath).toLowerCase();
  if (a === b) return true;
  const sep = path.sep;
  return a.startsWith(b.endsWith(sep) ? b : b + sep);
}

function rootForUri(uri) {
  const filePath = uriToPath(uri);
  let best = '';
  for (const folder of workspaceFolders) {
    if (!folder.path) continue;
    if (filePath && isPathInside(filePath, folder.path) && folder.path.length > best.length) {
      best = folder.path;
    }
  }
  if (best) return best;
  if (rootPath) return rootPath;
  return filePath ? path.dirname(filePath) : process.cwd();
}

function expandHome(value) {
  if (!value) return value;
  if (value === '~') return os.homedir();
  if (value.startsWith('~/') || value.startsWith('~\\')) {
    return path.join(os.homedir(), value.slice(2));
  }
  return value;
}

function i18nDirForUri(uri) {
  let dir = expandHome(config.i18nDir || 'res/languages/translation');
  if (path.isAbsolute(dir)) return dir;
  return path.resolve(rootForUri(uri), dir);
}

const languageCache = new Map();
const valuesCache = new Map();
const preferLanguages = ['zh', 'en', 'ja', 'hu'];

function listLanguages(dir) {
  const now = Date.now();
  const cached = languageCache.get(dir);
  if (cached && now - cached.at < 2000) return cached.langs;
  let langs = [];
  try {
    langs = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isFile() && /\.json$/i.test(entry.name))
      .map((entry) => entry.name.slice(0, -5))
      .sort((a, b) => {
        const ia = preferLanguages.indexOf(a);
        const ib = preferLanguages.indexOf(b);
        if (ia !== -1 || ib !== -1) {
          if (ia === -1) return 1;
          if (ib === -1) return -1;
          return ia - ib;
        }
        return a.localeCompare(b);
      });
  } catch (_) {
    langs = [];
  }
  languageCache.set(dir, { at: now, langs });
  return langs;
}

function flattenInto(source, prefix, out) {
  if (!source || typeof source !== 'object' || Array.isArray(source)) return;
  for (const [key, value] of Object.entries(source)) {
    const full = prefix ? prefix + '.' + key : key;
    if (typeof value === 'string') {
      out[full] = value;
    } else if (value && typeof value === 'object' && !Array.isArray(value)) {
      flattenInto(value, full, out);
    }
  }
}

function candidateFilesFor(dir, lang) {
  const files = [];
  const push = (name) => {
    const file = path.join(dir, name + '.json');
    if (!files.includes(file)) files.push(file);
  };
  push(lang);
  if (lang.includes('-')) push(lang.split('-')[0]);
  if (lang.includes('_')) push(lang.split('_')[0]);
  push(lang.toLowerCase());
  return files;
}

function loadValues(dir, lang) {
  if (!lang) return null;
  for (const file of candidateFilesFor(dir, lang)) {
    let stat;
    try {
      stat = fs.statSync(file);
    } catch (_) {
      continue;
    }
    if (!stat.isFile()) continue;
    const cached = valuesCache.get(file);
    if (cached && cached.mtimeMs === stat.mtimeMs && cached.size === stat.size) {
      return cached.values;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
      const values = {};
      flattenInto(parsed, '', values);
      valuesCache.set(file, { mtimeMs: stat.mtimeMs, size: stat.size, values });
      return values;
    } catch (error) {
      debug('failed to read translation file', file, error.message);
      return null;
    }
  }
  return null;
}

function hasKey(values, key) {
  return !!values && Object.prototype.hasOwnProperty.call(values, key);
}

function lookupTranslation(dir, lang, key) {
  const primary = loadValues(dir, lang);
  if (hasKey(primary, key)) {
    return { text: primary[key], missing: false, lang };
  }
  const fallbacks = [];
  for (const name of ['zh', 'en', ...listLanguages(dir)]) {
    if (!name || name === lang || fallbacks.includes(name)) continue;
    fallbacks.push(name);
  }
  for (const name of fallbacks) {
    const values = loadValues(dir, name);
    if (hasKey(values, key)) {
      return { text: values[key], missing: true, lang: name };
    }
  }
  return null;
}

function computeLineStarts(text) {
  const starts = [0];
  for (let i = 0; i < text.length; i++) {
    if (text.charCodeAt(i) === 10) starts.push(i + 1);
  }
  return starts;
}

function positionAtOffset(text, offset, starts) {
  starts = starts || computeLineStarts(text);
  let low = 0;
  let high = starts.length - 1;
  while (low < high) {
    const mid = (low + high + 1) >> 1;
    if (starts[mid] <= offset) low = mid;
    else high = mid - 1;
  }
  return { line: low, character: offset - starts[low] };
}

function offsetAtPosition(text, position, starts) {
  if (!position) return 0;
  starts = starts || computeLineStarts(text);
  if ((position.line | 0) < 0) return 0;
  if ((position.line | 0) >= starts.length) return text.length;
  const line = position.line | 0;
  const lineStart = starts[line];
  let lineEnd = line + 1 < starts.length ? starts[line + 1] : text.length;
  if (lineEnd > lineStart && text.charCodeAt(lineEnd - 1) === 10) lineEnd--;
  if (lineEnd > lineStart && text.charCodeAt(lineEnd - 1) === 13) lineEnd--;
  const character = Math.max(0, position.character | 0);
  return Math.min(lineStart + character, lineEnd);
}

function unescapeString(raw) {
  return raw.replace(/\\(u\{[0-9a-fA-F]+\}|u[0-9a-fA-F]{4}|x[0-9a-fA-F]{2}|.)/g, (match, code) => {
    if (code.startsWith('u{')) {
      try {
        return String.fromCodePoint(parseInt(code.slice(2, -1), 16));
      } catch (_) {
        return match;
      }
    }
    if (code.startsWith('u') && code.length === 5) {
      return String.fromCharCode(parseInt(code.slice(1), 16));
    }
    if (code.startsWith('x') && code.length === 3) {
      return String.fromCharCode(parseInt(code.slice(1), 16));
    }
    switch (code) {
      case 'n':
        return '\n';
      case 'r':
        return '\r';
      case 't':
        return '\t';
      case 'b':
        return '\b';
      case 'f':
        return '\f';
      case 'v':
        return '\v';
      case '0':
        return '\0';
      default:
        return code;
    }
  });
}

function extractLiteralParams(body, params) {
  const pattern = /([A-Za-z_$][\w$]*)\s*:\s*(?:'((?:[^'\\]|\\.)*)'|"((?:[^"\\]|\\.)*)"|(-?\d+(?:\.\d+)?)|(true|false))/g;
  let match;
  while ((match = pattern.exec(body))) {
    const name = match[1];
    if (match[2] !== undefined) params[name] = unescapeString(match[2]);
    else if (match[3] !== undefined) params[name] = unescapeString(match[3]);
    else if (match[4] !== undefined) params[name] = Number(match[4]);
    else if (match[5] !== undefined) params[name] = match[5] === 'true';
  }
}

function parseKeyFromArgs(args) {
  const trimmed = args.replace(/^\s+/, '');
  if (!trimmed) return null;
  const quote = trimmed[0];
  if (quote !== "'" && quote !== '"' && quote !== '`') return null;
  let raw = '';
  let i = 1;
  for (; i < trimmed.length; i++) {
    const ch = trimmed[i];
    if (ch === '\\') {
      raw += ch;
      if (i + 1 < trimmed.length) raw += trimmed[++i];
      continue;
    }
    if (ch === quote) break;
    if (quote !== '`' && (ch === '\n' || ch === '\r')) return null;
    raw += ch;
  }
  if (i >= trimmed.length) return null;
  const key = unescapeString(raw);
  if (!key || (quote === '`' && key.includes('$' + '{'))) return null;
  const params = {};
  const rest = trimmed.slice(i + 1);
  const paramMatch = /^\s*,\s*\{([\s\S]*)\}\s*,?\s*$/.exec(rest);
  if (paramMatch) extractLiteralParams(paramMatch[1], params);
  return { key, params };
}

function parseCallAt(text, callStart, openParen) {
  let depth = 0;
  let quote = null;
  for (let i = openParen; i < text.length; i++) {
    const ch = text[i];
    if (quote) {
      if (ch === '\\') {
        i++;
        continue;
      }
      if (ch === quote) quote = null;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      quote = ch;
      continue;
    }
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      if (nl < 0) return null;
      i = nl;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) return null;
      i = end + 1;
      continue;
    }
    if (ch === '(') {
      depth++;
    } else if (ch === ')') {
      depth--;
      if (depth === 0) {
        const end = i + 1;
        const args = text.slice(openParen + 1, i);
        const parsed = parseKeyFromArgs(args);
        if (!parsed) return null;
        return { start: callStart, end, key: parsed.key, params: parsed.params };
      }
    }
  }
  return null;
}

function skipString(text, start, quote) {
  let i = start + 1;
  while (i < text.length) {
    const ch = text[i];
    if (ch === '\\') {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (quote !== '`' && (ch === '\n' || ch === '\r')) return i;
    i++;
  }
  return i;
}

function isIdentStart(ch) {
  return /[A-Za-z_$]/.test(ch);
}

function isIdentPart(ch) {
  return /[A-Za-z0-9_$]/.test(ch);
}

function isConfiguredCall(expr, names) {
  if (names.has(expr)) return true;
  for (const name of names) {
    if (expr.endsWith('.' + name)) return true;
  }
  return false;
}

function findCalls(text, configuredNames) {
  const names = configuredNames instanceof Set ? configuredNames : new Set(configuredNames);
  const calls = [];
  let i = 0;
  const length = text.length;
  while (i < length) {
    const ch = text[i];
    if (ch === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      if (nl < 0) break;
      i = nl + 1;
      continue;
    }
    if (ch === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) break;
      i = end + 2;
      continue;
    }
    if (ch === "'" || ch === '"' || ch === '`') {
      i = skipString(text, i, ch);
      continue;
    }
    if (isIdentStart(ch)) {
      const start = i;
      i++;
      while (i < length && isIdentPart(text[i])) i++;
      while (i + 1 < length && text[i] === '.' && isIdentStart(text[i + 1])) {
        i += 2;
        while (i < length && isIdentPart(text[i])) i++;
      }
      const expr = text.slice(start, i);
      if (isConfiguredCall(expr, names)) {
        let j = i;
        while (j < length && /\s/.test(text[j])) j++;
        if (text[j] === '(') {
          const call = parseCallAt(text, start, j);
          if (call) {
            calls.push(call);
            i = call.end;
            continue;
          }
        }
      }
      continue;
    }
    i++;
  }
  return calls;
}

function analyzeDoc(doc) {
  if (!doc.calls || doc.callsRevision !== doc.revision) {
    doc.calls = findCalls(doc.text, config.functionNames);
    doc.callsRevision = doc.revision;
  }
  if (!doc.lineStartsRevision || doc.lineStartsRevision !== doc.revision) {
    doc.lineStarts = computeLineStarts(doc.text);
    doc.lineStartsRevision = doc.revision;
  }
  return doc;
}

function interpolateTemplate(text, params) {
  if (!params || Object.keys(params).length === 0) return text;
  return text.replace(/\{\{\s*([^{}]+?)\s*\}\}/g, (match, name) => {
    return Object.prototype.hasOwnProperty.call(params, name) ? String(params[name]) : match;
  });
}

function escapeMarkdownCode(text) {
  return String(text).replace(/`/g, '\\`');
}

function tooltipMarkdown(dir, key, languages) {
  const list = languages.length ? languages : [config.previewLanguage, 'zh'];
  const lines = ['**i18n** `' + escapeMarkdownCode(key) + '`'];
  const shown = [];
  for (const lang of list) {
    if (shown.includes(lang)) continue;
    shown.push(lang);
    const values = loadValues(dir, lang);
    const value = hasKey(values, key) ? values[key] : null;
    lines.push('- **' + lang + '**: ' + (value !== null ? value : missingText()));
  }
  return lines.join('\n');
}

function buildInlayHints(doc, range) {
  analyzeDoc(doc);
  const dir = i18nDirForUri(doc.uri);
  const languages = listLanguages(dir);
  const rangeStart = range ? offsetAtPosition(doc.text, range.start, doc.lineStarts) : 0;
  const rangeEnd = range ? offsetAtPosition(doc.text, range.end, doc.lineStarts) : doc.text.length;
  const hints = [];
  for (const call of doc.calls) {
    if (call.end < rangeStart || call.start > rangeEnd) continue;
    const found = lookupTranslation(dir, config.previewLanguage, call.key);
    if (!found) continue;
    const text = interpolateTemplate(found.text, call.params);
    const fallback = found.missing && found.lang ? fallbackSuffix(config.previewLanguage, found.lang) : '';
    hints.push({
      position: positionAtOffset(doc.text, call.end, doc.lineStarts),
      label: '→ ' + text + fallback,
      kind: 2,
      paddingLeft: true,
      paddingRight: false,
      tooltip: {
        kind: 'markdown',
        value: tooltipMarkdown(dir, call.key, languages)
      }
    });
  }
  return hints;
}

function callAtPosition(doc, position) {
  analyzeDoc(doc);
  const offset = offsetAtPosition(doc.text, position, doc.lineStarts);
  for (const call of doc.calls) {
    if (offset >= call.start && offset <= call.end) return call;
  }
  return null;
}

function buildHoverMarkdown(doc, position) {
  const call = callAtPosition(doc, position);
  if (!call) return null;
  const dir = i18nDirForUri(doc.uri);
  const languages = listLanguages(dir);
  const found = lookupTranslation(dir, config.previewLanguage, call.key);
  const lines = [tooltipMarkdown(dir, call.key, languages)];
  if (found) {
    lines.push('');
    lines.push(previewPrefix(config.previewLanguage) + '`' + escapeMarkdownCode(interpolateTemplate(found.text, call.params)) + '`');
  }
  return lines.join('\n');
}

function mergeHover(existing, ours) {
  if (!existing || typeof existing !== 'object') {
    return { contents: { kind: 'markdown', value: ours } };
  }
  const result = Object.assign({}, existing);
  const contents = existing.contents;
  if (contents === undefined || contents === null) {
    result.contents = { kind: 'markdown', value: ours };
  } else if (Array.isArray(contents)) {
    result.contents = contents.concat([ours]);
  } else if (typeof contents === 'string') {
    result.contents = contents + '\n\n---\n\n' + ours;
  } else if (contents && typeof contents === 'object') {
    if (contents.kind === 'markdown') {
      result.contents = { kind: 'markdown', value: (contents.value || '') + '\n\n---\n\n' + ours };
    } else if (contents.kind === 'plaintext') {
      result.contents = { kind: 'plaintext', value: (contents.value || '') + '\n\n' + ours };
    } else if (contents.language && contents.value !== undefined) {
      result.contents = [contents, ours];
    } else {
      result.contents = { kind: 'markdown', value: ours };
    }
  } else {
    result.contents = { kind: 'markdown', value: ours };
  }
  return result;
}

function standaloneInitializeResult() {
  return {
    capabilities: {
      textDocumentSync: {
        openClose: true,
        change: 1
      },
      hoverProvider: true,
      inlayHintProvider: true
    },
    serverInfo: {
      name: 'winc-i18n-preview',
      version: VERSION
    }
  };
}

function mergeInitializeResult(result) {
  const merged = result && typeof result === 'object' ? Object.assign({}, result) : {};
  const capabilities = merged.capabilities && typeof merged.capabilities === 'object' ? Object.assign({}, merged.capabilities) : {};
  capabilities.hoverProvider = true;
  capabilities.inlayHintProvider = true;
  if (!capabilities.textDocumentSync) {
    capabilities.textDocumentSync = { openClose: true, change: 1 };
  }
  merged.capabilities = capabilities;
  return merged;
}

function responseOk(id, result) {
  send({ jsonrpc: '2.0', id, result });
}

function responseError(id, code, message) {
  send({ jsonrpc: '2.0', id, error: { code, message } });
}

function sendToChild(message) {
  if (!child || !child.stdin.writable) return false;
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  try {
    child.stdin.write('Content-Length: ' + body.length + '\r\n\r\n');
    child.stdin.write(body);
    return true;
  } catch (error) {
    debug('write to ts server failed:', error.message);
    return false;
  }
}

function bundledTsCli() {
  const candidates = [];
  if (typeof __dirname === 'string' && __dirname) {
    candidates.push(
      path.join(__dirname, 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs'),
      path.join(__dirname, 'node_modules', 'typescript-language-server', 'lib', 'cli.js')
    );
  }
  for (const file of candidates) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch (_) {
      // try next
    }
  }
  return '';
}

function workspaceTsCli() {
  const candidates = [];
  const roots = [];
  if (rootPath) roots.push(rootPath);
  for (const folder of workspaceFolders) {
    if (folder.path && !roots.includes(folder.path)) roots.push(folder.path);
  }
  for (const root of roots) {
    let current = path.resolve(root);
    for (let depth = 0; depth < 6; depth++) {
      candidates.push(path.join(current, 'node_modules', 'typescript-language-server', 'lib', 'cli.mjs'));
      candidates.push(path.join(current, 'node_modules', 'typescript-language-server', 'lib', 'cli.js'));
      const parent = path.dirname(current);
      if (parent === current) break;
      current = parent;
    }
  }
  for (const file of candidates) {
    try {
      if (fs.statSync(file).isFile()) return file;
    } catch (_) {
      // try next
    }
  }
  return '';
}

function resolveTsLaunch() {
  const setting = (config.tsServer || 'auto').trim();
  if (!setting || setting.toLowerCase() === 'none' || setting.toLowerCase() === 'off') return null;

  if (setting === 'auto') {
    const bundled = bundledTsCli();
    if (bundled) {
      debug('using bundled typescript-language-server:', bundled);
      return { kind: 'node', args: [bundled, '--stdio'] };
    }
    const workspace = workspaceTsCli();
    if (workspace) {
      debug('using workspace typescript-language-server:', workspace);
      return { kind: 'node', args: [workspace, '--stdio'] };
    }
    debug('no local typescript-language-server found, trying PATH');
    return { kind: 'shell', command: 'typescript-language-server --stdio' };
  }

  if (setting.includes(' ')) {
    return { kind: 'shell', command: setting };
  }
  return { kind: 'shell', command: setting + ' --stdio' };
}

function handlePendingFallback() {
  const entries = Array.from(pending.values());
  pending.clear();
  for (const request of entries) {
    if (request.internal) continue;
    try {
      if (request.method === 'initialize') {
        responseOk(request.id, standaloneInitializeResult());
      } else if (request.method === 'textDocument/inlayHint') {
        responseOk(request.id, inlayHintsForParams(request.params));
      } else if (request.method === 'textDocument/hover') {
        responseOk(request.id, hoverForParams(request.params));
      } else {
        responseError(request.id, -32001, 'TypeScript language server is not available');
      }
    } catch (error) {
      debug('fallback response failed:', error.message);
      responseError(request.id, -32603, error.message);
    }
  }
}

function failQueuedRequests(message) {
  const entries = queuedRequests.splice(0);
  for (const entry of entries) {
    clearTimeout(entry.timer);
    responseError(entry.message.id, -32001, message);
  }
}

function flushQueuedRequests() {
  const entries = queuedRequests.splice(0);
  for (const entry of entries) {
    clearTimeout(entry.timer);
    if (!child || !childReady || !sendToChild(entry.message)) {
      responseError(entry.message.id, -32001, 'TypeScript language server is not available');
      continue;
    }
    pending.set(idKey(entry.message.id), {
      id: entry.message.id,
      method: entry.message.method,
      params: entry.message.params
    });
  }
}

function queueOrRespondRequest(message) {
  if (child && childReady) {
    if (sendToChild(message)) {
      pending.set(idKey(message.id), {
        id: message.id,
        method: message.method,
        params: message.params
      });
      return true;
    }
    responseError(message.id, -32001, 'TypeScript language server is not available');
    return true;
  }

  if (shuttingDown) {
    responseError(message.id, -32601, 'TypeScript language server is not available');
    return true;
  }

  if (restartTimer || restartInFlight) {
    const entry = { message, timer: null };
    entry.timer = setTimeout(() => {
      const index = queuedRequests.indexOf(entry);
      if (index >= 0) queuedRequests.splice(index, 1);
      responseError(message.id, -32001, 'TypeScript language server is restarting');
    }, 10000);
    queuedRequests.push(entry);
    return true;
  }

  return false;
}

function clearStableTimer() {
  if (stableTimer) {
    clearTimeout(stableTimer);
    stableTimer = null;
  }
}

function scheduleStableReset() {
  clearStableTimer();
  stableTimer = setTimeout(() => {
    stableTimer = null;
    if (!child || !childReady) return;
    restartAttempts = 0;
    debug('TypeScript server stable; restart attempts reset');
  }, TS_STABLE_RESET_MS);
  if (stableTimer.unref) stableTimer.unref();
}

function scheduleTsRestart() {
  if (restartTimer || shuttingDown) return;
  if (restartAttempts >= MAX_TS_RESTARTS) {
    debug('TypeScript server restart limit reached; exiting for Winc to restart');
    failQueuedRequests('TypeScript language server is not available');
    process.exit(1);
    return;
  }
  const delay = TS_RESTART_DELAYS[Math.min(restartAttempts, TS_RESTART_DELAYS.length - 1)];
  restartAttempts++;
  debug('scheduling TypeScript server restart attempt', restartAttempts, 'in', delay, 'ms');
  restartTimer = setTimeout(() => {
    restartTimer = null;
    restartTsServer();
  }, delay);
}

function onRestartAttemptFailed() {
  if (shuttingDown) return;
  if (restartAttempts >= MAX_TS_RESTARTS) {
    debug('TypeScript server restart limit reached; exiting for Winc to restart');
    failQueuedRequests('TypeScript language server is not available');
    process.exit(1);
    return;
  }
  scheduleTsRestart();
}

function restartTsServer() {
  if (shuttingDown) return;
  if (!lastChildInitializeParams) {
    restartInFlight = false;
    onRestartAttemptFailed();
    return;
  }
  restartInFlight = true;
  const forwarded = startChild(lastChildInitializeParams);
  if (!forwarded || !child) {
    restartInFlight = false;
    onRestartAttemptFailed();
    return;
  }
  const internalId = 'winc-i18n-restart-' + String(++internalRequestSequence);
  pending.set(idKey(internalId), {
    id: internalId,
    method: 'internal/initialize',
    params: null,
    internal: true
  });
  sendToChild({ jsonrpc: '2.0', id: internalId, method: 'initialize', params: forwarded });
}

function replayOpenDocuments() {
  for (const doc of docs.values()) {
    sendToChild({
      jsonrpc: '2.0',
      method: 'textDocument/didOpen',
      params: {
        textDocument: {
          uri: doc.uri,
          languageId: doc.languageId,
          version: doc.version,
          text: doc.text
        }
      }
    });
  }
}

function handleRestartInitializeResponse(request, message) {
  if (message.error) {
    debug('TypeScript restart initialize failed:', JSON.stringify(message.error));
    restartInFlight = false;
    clearStableTimer();
    restartAttempts = Math.max(restartAttempts, 1);
    const proc = child;
    child = null;
    childReady = false;
    if (proc) {
      try {
        proc.kill();
      } catch (_) {
        // ignore
      }
    }
    onRestartAttemptFailed();
    return;
  }

  debug('TypeScript server restarted');
  restartInFlight = false;
  childReady = true;
  childWasReady = true;
  scheduleStableReset();
  sendToChild({ jsonrpc: '2.0', method: 'initialized', params: {} });
  replayOpenDocuments();
  flushQueuedRequests();
}

function startChild(initializeParams) {
  if (child) return null;
  clearStableTimer();
  const launch = resolveTsLaunch();
  if (!launch) return null;
  try {
    const options = {
      cwd: rootPath || process.cwd(),
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    };
    if (launch.kind === 'node') {
      child = cp.spawn(process.execPath, launch.args, options);
    } else {
      child = cp.spawn(launch.command, Object.assign({ shell: true }, options));
    }
  } catch (error) {
    debug('failed to spawn TypeScript server:', error.message);
    child = null;
    return null;
  }

  childReady = false;
  const proc = child;
  const reader = new MessageReader((message) => onChildMessage(proc, message));
  proc.stdout.on('data', (chunk) => reader.feed(chunk));
  proc.stderr.on('data', (chunk) => {
    debug('ts server stderr:', chunk.toString('utf8').trim());
  });
  const gone = (reason) => {
    if (child !== proc) return;
    const wasRestart = restartInFlight;
    if (wasRestart) restartInFlight = false;
    clearStableTimer();
    debug('TypeScript server stopped:', reason);
    child = null;
    childReady = false;
    if (pending.size) handlePendingFallback();
    if (shuttingDown) return;
    if (wasRestart) {
      onRestartAttemptFailed();
      return;
    }
    if (childWasReady) {
      scheduleTsRestart();
    }
  };
  proc.on('error', (error) => {
    debug('TypeScript server error:', error.message);
    gone('error');
  });
  proc.on('exit', (code, signal) => gone('exit ' + (code || signal)));

  let forwarded = {};
  try {
    forwarded = JSON.parse(JSON.stringify(initializeParams || {}));
  } catch (_) {
    forwarded = {};
  }
  if (forwarded.capabilities && typeof forwarded.capabilities === 'object') {
    const capabilities = Object.assign({}, forwarded.capabilities);
    if (capabilities.general && typeof capabilities.general === 'object') {
      const general = Object.assign({}, capabilities.general);
      delete general.positionEncodings;
      capabilities.general = general;
    }
    forwarded.capabilities = capabilities;
  }
  return forwarded;
}

function inlayHintsForParams(params) {
  if (!params || !params.textDocument || !params.textDocument.uri) return [];
  const doc = docs.get(params.textDocument.uri);
  if (!doc) return [];
  try {
    return buildInlayHints(doc, params.range);
  } catch (error) {
    debug('inlay hints failed:', error.message);
    return [];
  }
}

function hoverForParams(params) {
  if (!params || !params.textDocument || !params.textDocument.uri || !params.position) return null;
  const doc = docs.get(params.textDocument.uri);
  if (!doc) return null;
  try {
    const markdown = buildHoverMarkdown(doc, params.position);
    if (!markdown) return null;
    return { contents: { kind: 'markdown', value: markdown } };
  } catch (error) {
    debug('hover failed:', error.message);
    return null;
  }
}

function onChildMessage(proc, message) {
  if (proc !== child) return;
  if (message && message.method) {
    send(message);
    return;
  }
  if (!message || message.id === undefined) return;
  const key = idKey(message.id);
  const request = pending.get(key);
  if (!request) {
    debug('dropping unmatched response from TypeScript server:', message.id);
    return;
  }
  pending.delete(key);

  if (request.internal || request.method === 'internal/initialize') {
    handleRestartInitializeResponse(request, message);
    return;
  }

  if (request.method === 'initialize') {
    if (message.error) {
      debug('TypeScript initialize failed:', JSON.stringify(message.error));
      clearStableTimer();
      childReady = false;
      const proc = child;
      child = null;
      if (proc) {
        try {
          proc.kill();
        } catch (_) {
          // ignore
        }
      }
      responseOk(request.id, standaloneInitializeResult());
    } else {
      childReady = true;
      childWasReady = true;
      scheduleStableReset();
      responseOk(request.id, mergeInitializeResult(message.result));
    }
    return;
  }

  if (request.method === 'textDocument/inlayHint') {
    const ours = inlayHintsForParams(request.params);
    if (Array.isArray(message.result)) {
      const merged = message.result.concat(ours);
      merged.sort((a, b) => {
        if (!a.position || !b.position) return 0;
        return a.position.line - b.position.line || a.position.character - b.position.character;
      });
      responseOk(request.id, merged);
    } else {
      responseOk(request.id, ours);
    }
    return;
  }

  if (request.method === 'textDocument/hover') {
    const oursMarkdown = hoverMarkdownForRequest(request.params);
    if (oursMarkdown) {
      if (message.error) {
        responseOk(request.id, { contents: { kind: 'markdown', value: oursMarkdown } });
      } else {
        responseOk(request.id, mergeHover(message.result, oursMarkdown));
      }
    } else if (message.error) {
      responseError(request.id, message.error.code, message.error.message);
    } else {
      responseOk(request.id, message.result !== undefined ? message.result : null);
    }
    return;
  }

  if (message.error) {
    responseError(request.id, message.error.code, message.error.message);
  } else {
    responseOk(request.id, message.result !== undefined ? message.result : null);
  }
}

function hoverMarkdownForRequest(params) {
  if (!params || !params.textDocument || !params.textDocument.uri || !params.position) return null;
  const doc = docs.get(params.textDocument.uri);
  if (!doc) return null;
  try {
    return buildHoverMarkdown(doc, params.position);
  } catch (error) {
    debug('hover markdown failed:', error.message);
    return null;
  }
}

function onClientMessage(message) {
  if (!message || typeof message !== 'object') return;

  if (!message.method) {
    if (child && childReady) sendToChild(message);
    return;
  }

  const method = message.method;
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');

  if (method === 'initialize') {
    if (message.params && typeof message.params.locale === 'string' && message.params.locale) {
      clientLocale = message.params.locale;
    }
    updateWorkspace(message.params || {});
    const childParams = startChild(message.params || {});
    if (child && childParams) {
      lastChildInitializeParams = childParams;
      pending.set(idKey(message.id), { id: message.id, method, params: message.params });
      sendToChild({ jsonrpc: '2.0', id: message.id, method, params: childParams });
    } else {
      responseOk(message.id, standaloneInitializeResult());
    }
    return;
  }

  if (method === 'textDocument/didOpen') {
    const item = message.params && message.params.textDocument;
    if (item && item.uri) {
      docs.set(item.uri, {
        uri: item.uri,
        languageId: item.languageId,
        version: item.version,
        text: typeof item.text === 'string' ? item.text : '',
        revision: 1,
        calls: null,
        callsRevision: -1,
        lineStarts: null,
        lineStartsRevision: -1
      });
    }
    if (child && childReady) sendToChild(message);
    return;
  }

  if (method === 'textDocument/didChange') {
    const params = message.params || {};
    const item = params.textDocument || {};
    const doc = item.uri ? docs.get(item.uri) : null;
    if (doc) {
      const changes = Array.isArray(params.contentChanges) ? params.contentChanges : [];
      for (const change of changes) {
        if (!change || typeof change.text !== 'string') continue;
        if (change.range) {
          const starts = computeLineStarts(doc.text);
          const start = offsetAtPosition(doc.text, change.range.start, starts);
          const end = offsetAtPosition(doc.text, change.range.end, starts);
          doc.text = doc.text.slice(0, start) + change.text + doc.text.slice(end);
        } else {
          doc.text = change.text;
        }
      }
      doc.version = item.version;
      doc.revision++;
      doc.calls = null;
      doc.lineStarts = null;
    }
    if (child && childReady) sendToChild(message);
    return;
  }

  if (method === 'textDocument/didClose') {
    const item = message.params && message.params.textDocument;
    if (item && item.uri) docs.delete(item.uri);
    if (child && childReady) sendToChild(message);
    return;
  }

  if (method === 'shutdown') {
    shuttingDown = true;
    if (restartTimer) {
      clearTimeout(restartTimer);
      restartTimer = null;
    }
    clearStableTimer();
    restartInFlight = false;
    failQueuedRequests('TypeScript language server is shutting down');
    if (child && childReady && hasId) {
      pending.set(idKey(message.id), { id: message.id, method, params: message.params });
      sendToChild(message);
    } else {
      if (child) {
        const proc = child;
        child = null;
        childReady = false;
        try {
          proc.kill();
        } catch (_) {
          // ignore
        }
      }
      if (hasId) responseOk(message.id, null);
    }
    return;
  }

  if (method === 'exit') {
    shuttingDown = true;
    clearStableTimer();
    if (child && childReady) sendToChild(message);
    process.exit(0);
    return;
  }

  if (hasId) {
    if (method === 'textDocument/inlayHint') {
      if (child && childReady && sendToChild(message)) {
        pending.set(idKey(message.id), { id: message.id, method, params: message.params });
      } else {
        responseOk(message.id, inlayHintsForParams(message.params));
      }
      return;
    }
    if (method === 'textDocument/hover') {
      if (child && childReady && sendToChild(message)) {
        pending.set(idKey(message.id), { id: message.id, method, params: message.params });
      } else {
        const hover = hoverForParams(message.params);
        responseOk(message.id, hover);
      }
      return;
    }
    if (queueOrRespondRequest(message)) return;
    responseError(message.id, -32601, 'TypeScript language server is not available');
    return;
  }

  if (child && childReady) sendToChild(message);
}

const clientReader = new MessageReader(onClientMessage);
process.stdin.on('data', (chunk) => clientReader.feed(chunk));
process.stdin.on('end', () => {
  if (child) {
    try {
      child.stdin.end();
    } catch (_) {
      // ignore
    }
  }
  process.exit(0);
});
process.on('uncaughtException', (error) => {
  debug('uncaught exception:', error && error.stack ? error.stack : error);
});
process.on('unhandledRejection', (error) => {
  debug('unhandled rejection:', error);
});
