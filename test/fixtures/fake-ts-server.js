'use strict';

let buffer = Buffer.alloc(0);
const docs = new Set();
const crashAfterInit = process.argv.includes('--crash-after-init');

function send(message) {
  const body = Buffer.from(JSON.stringify(message), 'utf8');
  process.stdout.write('Content-Length: ' + body.length + '\r\n\r\n');
  process.stdout.write(body);
}

function handle(message) {
  if (!message || typeof message !== 'object') return;
  const method = message.method;
  const hasId = Object.prototype.hasOwnProperty.call(message, 'id');

  if (method === 'initialize' && hasId) {
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        capabilities: {
          textDocumentSync: { openClose: true, change: 1 },
          completionProvider: {},
          hoverProvider: true,
          inlayHintProvider: true
        },
        serverInfo: { name: 'fake-ts-server', version: String(process.pid) }
      }
    });
    if (crashAfterInit) {
      setTimeout(() => process.exit(3), 50);
    }
    return;
  }

  if (method === 'textDocument/didOpen') {
    const uri = message.params && message.params.textDocument && message.params.textDocument.uri;
    if (uri) docs.add(uri);
    return;
  }

  if (method === 'textDocument/didClose') {
    const uri = message.params && message.params.textDocument && message.params.textDocument.uri;
    if (uri) docs.delete(uri);
    return;
  }

  if (method === 'textDocument/completion' && hasId) {
    const uri = message.params && message.params.textDocument && message.params.textDocument.uri;
    send({
      jsonrpc: '2.0',
      id: message.id,
      result: {
        isIncomplete: false,
        items: [
          {
            label: 'pid-' + String(process.pid),
            detail: 'hasDoc=' + (docs.has(uri) ? '1' : '0')
          }
        ]
      }
    });
    return;
  }

  if (method === 'test/crash') {
    process.exit(2);
  }

  if (method === 'shutdown' && hasId) {
    send({ jsonrpc: '2.0', id: message.id, result: null });
    return;
  }

  if (method === 'exit') {
    process.exit(0);
  }
}

function feed(chunk) {
  buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk;
  for (;;) {
    const headerEnd = buffer.indexOf('\r\n\r\n');
    if (headerEnd < 0) return;
    const header = buffer.slice(0, headerEnd).toString('ascii');
    const match = /(?:^|\r\n)content-length\s*:\s*(\d+)/i.exec(header);
    if (!match) {
      buffer = buffer.slice(headerEnd + 4);
      continue;
    }
    const length = parseInt(match[1], 10);
    const start = headerEnd + 4;
    if (buffer.length < start + length) return;
    const body = buffer.slice(start, start + length).toString('utf8');
    buffer = buffer.slice(start + length);
    try {
      handle(JSON.parse(body));
    } catch (_) {
      // ignore malformed messages in the test stub
    }
  }
}

process.stdin.on('data', (chunk) => feed(chunk));
process.stdin.on('end', () => process.exit(0));
