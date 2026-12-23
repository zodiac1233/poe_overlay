// Offline smoke test for LiveTransport in headless Electron: real localhost
// RFC 6455 WebSocket handshake verifying Origin, User-Agent, merged Cookie
// headers, frame delivery, and HTTP 401 refusal stopping retries.
const { app, session } = require('electron');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const http = require('node:http');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { setTimeout: wait } = require('node:timers/promises');

const dir = fs.mkdtempSync(join(tmpdir(), 'xilehud-live-transport-'));
app.setPath('userData', dir);
app.on('window-all-closed', () => {});
app.on('quit', () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch {} });

function wsTextFrame(text) {
  const payload = Buffer.from(text, 'utf8');
  if (payload.length >= 126) throw Error('Frame helper supports < 126 bytes');
  return Buffer.concat([Buffer.from([0x81, payload.length]), payload]);
}

async function until(fn, what, timeout = 6000) {
  const end = Date.now() + timeout;
  do { if (await fn()) return; await wait(20); } while (Date.now() < end);
  throw Error('Timed out waiting for ' + what);
}

app.whenReady().then(async () => {
  let server;
  let transport;
  try {
    const seenHeaders = [];
    server = http.createServer((_req, res) => { res.statusCode = 404; res.end(); });
    server.on('upgrade', (req, socket) => {
      seenHeaders.push({ url: req.url, headers: req.headers });
      if (req.url === '/refused') {
        socket.write('HTTP/1.1 401 Unauthorized\r\nContent-Length: 0\r\nConnection: close\r\n\r\n');
        socket.end();
        return;
      }
      const key = req.headers['sec-websocket-key'];
      const accept = crypto.createHash('sha1').update(key + '258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');
      socket.write(
        'HTTP/1.1 101 Switching Protocols\r\n' +
        'Upgrade: websocket\r\n' +
        'Connection: Upgrade\r\n' +
        `Sec-WebSocket-Accept: ${accept}\r\n\r\n`
      );
      socket.write(wsTextFrame('{"auth":true}'));
      socket.write(wsTextFrame('{"result":"tok-live-1","count":1}'));
    });

    await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();

    const { createLiveTransport } = require(join(__dirname, '..', 'dist/main/live/liveTransport.js'));
    transport = createLiveTransport({
      urlPattern: new RegExp(`^ws://127\\.0\\.0\\.1:${port}/`),
      connectSrc: `ws://127.0.0.1:${port}`,
      readCookies: async () => [
        { name: 'POESESSID', value: 'test-session-val' },
        { name: 'cf_clearance', value: 'test-cf-val' }
      ]
    });

    session.defaultSession.webRequest.onBeforeSendHeaders({ urls: [`ws://127.0.0.1:${port}/*`] }, (details, cb) => {
      const requestHeaders = transport.requestHeaders(details);
      cb(requestHeaders ? { requestHeaders } : {});
    });
    session.defaultSession.webRequest.onHeadersReceived({ urls: [`ws://127.0.0.1:${port}/*`] }, (details, cb) => {
      transport.responseHeaders(details);
      cb({});
    });

    // 1. Successful WebSocket connection + merged cookies + frames.
    let opened = false;
    const messages = [];
    const sock = transport.connect(`ws://127.0.0.1:${port}/ok`)({
      open: () => { opened = true; },
      message: text => messages.push(text),
      close: () => {}
    });
    await until(() => opened && messages.length >= 2, 'ws frames received');
    assert.deepEqual(messages, ['{"auth":true}', '{"result":"tok-live-1","count":1}']);
    const okReq = seenHeaders.find(r => r.url === '/ok');
    assert.ok(okReq, 'upgrade request recorded');
    assert.equal(okReq.headers.origin, 'https://www.pathofexile.com');
    assert.match(okReq.headers['user-agent'], /^XileHUD\//);
    assert.match(okReq.headers.cookie, /POESESSID=test-session-val/);
    assert.match(okReq.headers.cookie, /cf_clearance=test-cf-val/);
    sock.close();

    // 2. HTTP 401 on WS handshake surfaces refused: true to LiveSession.
    let closeInfo;
    transport.connect(`ws://127.0.0.1:${port}/refused`)({
      open: () => {},
      message: () => {},
      close: info => { closeInfo = info; }
    });
    await until(() => !!closeInfo, '401 refusal close');
    assert.equal(closeInfo.refused, true, '401 handshake reports refused: true');

    transport.close();
    server.close();
    console.log('live transport smoke: PASS');
    app.exit(0);
  } catch (error) {
    console.error('live transport smoke: FAIL', error);
    try { transport?.close(); } catch {}
    try { server?.close(); } catch {}
    app.exit(1);
  }
});
