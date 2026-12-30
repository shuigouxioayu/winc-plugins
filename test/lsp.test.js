'use strict';

const assert = require('assert');
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { pathToFileURL } = require('url');

const pluginDir = path.resolve(__dirname, '..');
const workspaceDir = path.join(__dirname, 'fixtures', 'workspace');
const sampleFile = path.join(workspaceDir, 'src', 'sample.ts');
const i18nDir = 'res/languages/translation';

class LspClient {
  constructor(args, direct = false) {
    const spawnArgs = direct ? args : [path.join(pluginDir, 'lsp.js'), ...args];
    this.proc = cp.spawn(process.execPath, spawnArgs, {
      cwd: pluginDir,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true
    });
    this.buffer = Buffer.alloc(0);
    this.nextId = 1;
    this.waiting = new Map();
    this.stderr = '';
    this.proc.stderr.on('data', (chunk) => {
      this.stderr += chunk.toString('utf8');
    });
    this.proc.stdout.on('data', (chunk) => this.feed(chunk));
    this.proc.stdin.on('error', () => {});
    this.exited = false;
    this.exitCode = null;
    this.exitSignal = null;
    this.proc.on('exit', (code, signal) => {
      this.exited = true;
      this.exitCode = code;
      this.exitSignal = signal;
      for (const [, entry] of this.waiting) entry.reject(new Error('process exited: ' + (code || signal)));
      this.waiting.clear();
    });
  }

  waitForExit(timeoutMs = 20000) {
    if (this.exited) return Promise.resolve({ code: this.exitCode, signal: this.exitSignal });
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error('timeout waiting for process exit')), timeoutMs);
      this.proc.on('exit', (code, signal) => {
        clearTimeout(timer);
        resolve({ code, signal });
      });
    });
  }

  feed(chunk) {
    this.buffer = this.buffer.length ? Buffer.concat([this.buffer, chunk]) : chunk;
    for (;;) {
      const end = this.buffer.indexOf('\r\n\r\n');
      if (end < 0) return;
      const header = this.buffer.slice(0, end).toString('ascii');
      const match = /content-length:\s*(\d+)/i.exec(header);
      if (!match) {
        this.buffer = this.buffer.slice(end + 4);
        continue;
      }
      const length = parseInt(match[1], 10);
      const start = end + 4;
      if (this.buffer.length < start + length) return;
      const body = this.buffer.slice(start, start + length).toString('utf8');
      this.buffer = this.buffer.slice(start + length);
      const message = JSON.parse(body);
      if (message.id !== undefined && this.waiting.has(message.id)) {
        const entry = this.waiting.get(message.id);
        this.waiting.delete(message.id);
        clearTimeout(entry.timer);
        if (message.error) entry.reject(new Error(JSON.stringify(message.error)));
        else entry.resolve(message.result);
      }
    }
  }

  send(message) {
    const body = Buffer.from(JSON.stringify(message), 'utf8');
    this.proc.stdin.write('Content-Length: ' + body.length + '\r\n\r\n');
    this.proc.stdin.write(body);
  }

  request(method, params, timeoutMs = 20000) {
    const id = this.nextId++;
    return new Promise((resolve, reject) => {
      const timer = setTimeout(() => {
        this.waiting.delete(id);
        reject(new Error('timeout waiting for ' + method + '\nstderr: ' + this.stderr));
      }, timeoutMs);
      this.waiting.set(id, { resolve, reject, timer });
      this.send({ jsonrpc: '2.0', id, method, params });
    });
  }

  notify(method, params) {
    this.send({ jsonrpc: '2.0', method, params });
  }

  async close() {
    if (this.exited) return;
    try {
      await this.request('shutdown', null, 3000).catch(() => {});
      this.notify('exit', null);
    } catch (_) {
      // ignore
    }
    await new Promise((resolve) => {
      const timer = setTimeout(() => {
        try {
          this.proc.kill();
        } catch (_) {
          // ignore
        }
        resolve();
      }, 1500);
      this.proc.on('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
  }
}

function initializeParams(locale = 'zh-CN') {
  return {
    processId: process.pid,
    locale,
    rootUri: pathToFileURL(workspaceDir).toString(),
    workspaceFolders: [{ uri: pathToFileURL(workspaceDir).toString(), name: 'fixture' }],
    capabilities: {}
  };
}

function hoverPosition(text, key) {
  const lines = text.split('\n');
  const line = lines.findIndex((item) => item.includes("strings('" + key + "'"));
  assert.ok(line >= 0, 'fixture line not found for ' + key);
  const character = lines[line].indexOf(key) + 3;
  return { line, character };
}

async function openSample(client) {
  const text = fs.readFileSync(sampleFile, 'utf8');
  client.notify('textDocument/didOpen', {
    textDocument: {
      uri: pathToFileURL(sampleFile).toString(),
      languageId: 'typescript',
      version: 1,
      text
    }
  });
  return text;
}

function fullRange(text) {
  return {
    start: { line: 0, character: 0 },
    end: { line: text.split('\n').length, character: 0 }
  };
}

async function testStandalone(lang, expectations, locale = 'zh-CN') {
  const client = new LspClient(['--i18n-dir', i18nDir, '--lang', lang, '--ts', 'none']);
  try {
    const init = await client.request('initialize', initializeParams(locale));
    assert.strictEqual(init.capabilities.inlayHintProvider, true);
    assert.strictEqual(init.capabilities.hoverProvider, true);
    client.notify('initialized', {});
    const text = await openSample(client);
    const hints = await client.request('textDocument/inlayHint', {
      textDocument: { uri: pathToFileURL(sampleFile).toString() },
      range: fullRange(text)
    });
    assert.ok(Array.isArray(hints), 'hints should be an array');
    assert.strictEqual(hints.length, 4, 'expected 4 i18n hints, got ' + JSON.stringify(hints));
    for (const expected of expectations.hints) {
      assert.ok(
        hints.some((hint) => hint.label.includes(expected)),
        'missing hint label ' + JSON.stringify(expected) + ' in ' + JSON.stringify(hints.map((h) => h.label))
      );
    }
    const hover = await client.request('textDocument/hover', {
      textDocument: { uri: pathToFileURL(sampleFile).toString() },
      position: hoverPosition(text, 'all_apps_count')
    });
    assert.ok(hover && hover.contents && hover.contents.value, 'expected hover contents');
    for (const expected of expectations.hover) {
      assert.ok(hover.contents.value.includes(expected), 'missing hover text ' + JSON.stringify(expected));
    }
    console.log('standalone[' + lang + '] ok:', hints.map((h) => h.label).join(' | '));
  } finally {
    await client.close();
  }
}

async function testConfiguredFunctions() {
  const client = new LspClient([
    '--i18n-dir',
    i18nDir,
    '--lang',
    'zh',
    '--functions',
    '$t, i18n.t, tr',
    '--ts',
    'none'
  ]);
  try {
    const init = await client.request('initialize', initializeParams());
    assert.strictEqual(init.capabilities.inlayHintProvider, true);
    client.notify('initialized', {});
    const virtualFile = path.join(workspaceDir, 'src', 'virtual_i18n.ts');
    const text = [
      "import { $t, i18n, strings, tr } from './i18n';",
      "const a = $t('all_devices');",
      'const b = i18n.t("all_apps");',
      "const c = tr('all_apps_count', { count: 5 });",
      "const d = strings('all_devices_count', { count });",
      "const e = this.$t('usage');"
    ].join('\n');
    const uri = pathToFileURL(virtualFile).toString();
    client.notify('textDocument/didOpen', {
      textDocument: {
        uri,
        languageId: 'typescript',
        version: 1,
        text
      }
    });
    const hints = await client.request('textDocument/inlayHint', {
      textDocument: { uri },
      range: fullRange(text)
    });
    assert.strictEqual(hints.length, 4, 'expected 4 configured-function hints, got ' + JSON.stringify(hints));
    const labels = hints.map((hint) => hint.label);
    assert.ok(labels.some((label) => label.includes('全部设备') && !label.includes('{{count}}')));
    assert.ok(labels.some((label) => label.includes('全部应用') && !label.includes('{{count}}')));
    assert.ok(labels.some((label) => label.includes('全部应用（5）')));
    assert.ok(labels.some((label) => label.includes('使用流量')));
    console.log('configured functions ok:', labels.join(' | '));
  } finally {
    await client.close();
  }
}

async function testInlineManifest() {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(pluginDir, 'plugins', 'i18n-preview', 'plugin.json'), 'utf8')
  );
  const defaults = {};
  for (const setting of manifest.contributes.settings) {
    defaults[setting.key] = String(setting.default);
  }
  const server = manifest.contributes.languageServers.find((item) => item.language === 'tsx');
  assert.ok(server, 'tsx language server entry missing');
  assert.ok(Array.isArray(server.args), 'languageServers.args missing; run npm run build');

  const settings = Object.assign({}, defaults, { tsServer: 'none' });
  const args = server.args.map((arg) =>
    arg.replace(/\$\{setting:([^}]+)\}/g, (match, key) => {
      return Object.prototype.hasOwnProperty.call(settings, key) ? settings[key] : match;
    })
  );
  const commandLineLength = server.command.length + args.reduce((sum, arg) => sum + arg.length + 3, 0);
  assert.ok(commandLineLength < 30000, 'inline command line too long: ' + commandLineLength);

  const client = new LspClient([...args], true);
  try {
    const init = await client.request('initialize', initializeParams());
    assert.strictEqual(init.capabilities.inlayHintProvider, true);
    client.notify('initialized', {});
    const text = await openSample(client);
    const hints = await client.request('textDocument/inlayHint', {
      textDocument: { uri: pathToFileURL(sampleFile).toString() },
      range: fullRange(text)
    });
    assert.strictEqual(hints.length, 4, 'expected 4 inline hints, got ' + JSON.stringify(hints));
    assert.ok(hints.some((hint) => hint.label.includes('全部应用（{{count}}）')));
    console.log('inline manifest ok: commandLineLength=', commandLineLength, 'hints=', hints.length);
  } finally {
    await client.close();
  }
}

async function testTsRestart() {
  const fakeServer = path.join(__dirname, 'fixtures', 'fake-ts-server.js');
  const command = '"' + process.execPath + '" "' + fakeServer + '"';
  const client = new LspClient(['--i18n-dir', i18nDir, '--lang', 'zh', '--ts', command]);
  try {
    const init = await client.request('initialize', initializeParams(), 20000);
    assert.ok(init.capabilities.completionProvider, 'expected fake TypeScript completionProvider');
    client.notify('initialized', {});
    const text = await openSample(client);
    const uri = pathToFileURL(sampleFile).toString();
    const position = hoverPosition(text, 'all_apps_count');

    const completionBefore = await client.request('textDocument/completion', {
      textDocument: { uri },
      position
    });
    const itemsBefore = Array.isArray(completionBefore) ? completionBefore : completionBefore.items;
    const beforeItem = itemsBefore.find((item) => String(item.label).startsWith('pid-'));
    assert.ok(beforeItem, 'expected fake TS completion label');
    assert.ok(String(beforeItem.detail).includes('hasDoc=1'), 'expected document to be open before crash');

    client.notify('test/crash', null);

    let afterItem = null;
    const deadline = Date.now() + 12000;
    while (Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 400));
      try {
        const completionAfter = await client.request(
          'textDocument/completion',
          { textDocument: { uri }, position },
          3000
        );
        const itemsAfter = Array.isArray(completionAfter) ? completionAfter : completionAfter.items;
        const candidate = itemsAfter.find((item) => String(item.label).startsWith('pid-'));
        if (candidate && candidate.label !== beforeItem.label) {
          afterItem = candidate;
          break;
        }
      } catch (_) {
        // The proxy may be restarting the TypeScript server; retry.
      }
    }
    assert.ok(afterItem, 'TypeScript server did not restart after unexpected exit');
    assert.ok(String(afterItem.detail).includes('hasDoc=1'), 'open document was not replayed after restart');
    console.log('ts restart ok:', beforeItem.label, '->', afterItem.label, afterItem.detail);
  } finally {
    await client.close();
  }
}

async function testTsCrashLoop() {
  const fakeServer = path.join(__dirname, 'fixtures', 'fake-ts-server.js');
  const command = '"' + process.execPath + '" "' + fakeServer + '" --crash-after-init';
  const client = new LspClient(['--i18n-dir', i18nDir, '--lang', 'zh', '--ts', command]);
  try {
    const init = await client.request('initialize', initializeParams(), 20000);
    assert.ok(init.capabilities.hoverProvider, 'expected initialize result before crash');
    const exit = await client.waitForExit(25000);
    assert.strictEqual(exit.code, 1, 'expected proxy to exit after restart limit, got ' + JSON.stringify(exit));
    console.log('ts crash loop ok: exited after restart limit');
  } finally {
    await client.close();
  }
}

async function testProxy() {
  const client = new LspClient(['--i18n-dir', i18nDir, '--lang', 'zh', '--ts', 'auto']);
  try {
    const params = initializeParams();
    params.capabilities = {
      textDocument: {
        hover: { contentFormat: ['markdown', 'plaintext'] },
        inlayHint: {}
      }
    };
    const init = await client.request('initialize', params, 30000);
    assert.strictEqual(init.capabilities.inlayHintProvider, true);
    assert.strictEqual(init.capabilities.hoverProvider, true);
    assert.ok(init.capabilities.completionProvider, 'expected TypeScript completionProvider through proxy');
    client.notify('initialized', {});
    const text = await openSample(client);
    const hints = await client.request('textDocument/inlayHint', {
      textDocument: { uri: pathToFileURL(sampleFile).toString() },
      range: fullRange(text)
    });
    assert.ok(Array.isArray(hints), 'hints should be an array');
    assert.ok(
      hints.some((hint) => hint.label.includes('全部应用（{{count}}）')),
      'expected Chinese i18n hint, got ' + JSON.stringify(hints.map((h) => h.label))
    );

    const position = hoverPosition(text, 'all_apps_count');
    const hover = await client.request('textDocument/hover', {
      textDocument: { uri: pathToFileURL(sampleFile).toString() },
      position
    });
    assert.ok(hover && hover.contents, 'expected hover result');
    const hoverText = JSON.stringify(hover.contents);
    assert.ok(hoverText.includes('全部应用'), 'expected i18n content in hover: ' + hoverText);
    assert.ok(hoverText.includes('All apps'), 'expected English translation in hover: ' + hoverText);

    const completion = await client.request(
      'textDocument/completion',
      {
        textDocument: { uri: pathToFileURL(sampleFile).toString() },
        position
      },
      20000
    );
    const completionItems = Array.isArray(completion) ? completion : completion && completion.items;
    assert.ok(Array.isArray(completionItems), 'expected completion items through proxy');
    console.log(
      'proxy ok: completionProvider=',
      !!init.capabilities.completionProvider,
      'hints=',
      hints.length,
      'completionItems=',
      completionItems.length
    );
  } finally {
    await client.close();
  }
}

(async () => {
  await testStandalone('zh', {
    hints: ['全部设备（{{count}}）', '全部设备', '全部应用（{{count}}）', '全部应用'],
    hover: ['all_apps_count', '全部应用', 'All apps']
  });
  await testStandalone('en', {
    hints: ['All devices ({{count}})', 'All devices', 'All apps ({{count}})', 'All apps'],
    hover: ['All apps ({{count}})']
  });
  await testStandalone('ja', {
    hints: ['[ja 缺失，回退 zh]', '全部应用（{{count}}）'],
    hover: ['**ja**', '全部应用', 'All apps', '预览（ja）：']
  });
  await testStandalone('zh-CN', {
    hints: ['全部设备（zh-CN，{{count}}）', '全部应用（zh-CN，{{count}}）'],
    hover: ['all_apps_count', '全部应用（zh-CN，{{count}}）']
  });
  await testStandalone(
    'ja',
    {
      hints: ['[ja missing, fallback zh]', '全部应用（{{count}}）'],
      hover: ['(missing)', 'Preview (ja):']
    },
    'en-US'
  );
  await testConfiguredFunctions();
  await testInlineManifest();
  await testTsRestart();
  await testTsCrashLoop();
  await testProxy();
  console.log('all tests passed');
})().catch((error) => {
  console.error(error && error.stack ? error.stack : error);
  process.exit(1);
});
