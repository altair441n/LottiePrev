const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const http = require('node:http');
const os = require('node:os');
const path = require('node:path');

const lottie = require('../src/script/lottie.js');

const SAMPLE_PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=',
  'base64'
);

function makeValidLottie(extra = {}) {
  return {
    v: '5.9.6',
    fr: 30,
    ip: 0,
    op: 60,
    w: 200,
    h: 200,
    layers: [],
    assets: [],
    ...extra
  };
}

function startServer(handler) {
  return new Promise((resolve) => {
    const server = http.createServer(handler);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      resolve({
        url: `http://127.0.0.1:${addr.port}`,
        close: () => new Promise((r) => server.close(r))
      });
    });
  });
}

test('loadLottieFile embeds sibling images, blocks traversal, and preserves remote asset URLs', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-file-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-outside-'));
  try {
    fs.mkdirSync(path.join(tmpDir, 'images'));
    fs.writeFileSync(path.join(tmpDir, 'images', 'ok.png'), SAMPLE_PNG);
    fs.writeFileSync(path.join(outsideDir, 'leak.png'), SAMPLE_PNG);

    const jsonPath = path.join(tmpDir, 'anim.json');
    const data = makeValidLottie({
      assets: [
        { id: 'img_ok', u: 'images/', p: 'ok.png', e: 0 },
        { id: 'img_escape', u: '../', p: `${path.basename(outsideDir)}/leak.png`, e: 0 },
        { id: 'img_remote', u: 'https://cdn.example.com/img/', p: 'r.png', e: 0 },
        { id: 'img_file_scheme', u: '', p: 'file:///etc/passwd', e: 0 },
        { id: 'img_local_ssrf', u: 'http://127.0.0.1:8080/', p: 'secret.png', e: 0 }
      ]
    });
    fs.writeFileSync(jsonPath, JSON.stringify(data));

    const res = lottie.loadLottieFile(jsonPath);
    assert.equal(res.success, true);
    assert.equal(res.data.assets[0].e, 1);
    assert.ok(res.data.assets[0].p.startsWith('data:image/png;base64,'));
    assert.equal(res.data.assets[1].p, '');
    assert.equal(res.data.assets[2].u, 'https://cdn.example.com/img/');
    assert.equal(res.data.assets[2].p, 'r.png');
    assert.equal(res.data.assets[3].p, '');
    assert.equal(res.data.assets[4].p, '');
    assert.equal(res.missingAssets.length, 3);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('loadLottieFile rejects directory, oversized file, invalid JSON, and non-Lottie JSON', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-bad-'));
  try {
    const dirJson = path.join(tmpDir, 'folder.json');
    fs.mkdirSync(dirJson);
    assert.equal(lottie.loadLottieFile(dirJson).code, 'NOT_FILE');

    const badJson = path.join(tmpDir, 'broken.json');
    fs.writeFileSync(badJson, '{broken');
    assert.equal(lottie.loadLottieFile(badJson).code, 'INVALID_JSON');

    const notLottie = path.join(tmpDir, 'plain.json');
    fs.writeFileSync(notLottie, JSON.stringify({ hello: 'world' }));
    assert.equal(lottie.loadLottieFile(notLottie).code, 'NOT_LOTTIE');

    const bigJson = path.join(tmpDir, 'big.json');
    fs.writeFileSync(bigJson, JSON.stringify(makeValidLottie()));
    assert.equal(lottie.loadLottieFile(bigJson, { maxJsonBytes: 10 }).code, 'TOO_LARGE');

    const bomJson = path.join(tmpDir, 'bom.json');
    fs.writeFileSync(bomJson, `\uFEFF${JSON.stringify(makeValidLottie())}`);
    assert.equal(lottie.loadLottieFile(bomJson).success, true);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

test('loadLottieFromUrl loads JSON, embeds valid remote images, and rejects bad MIME/protocol/size/abort', async () => {
  const srv = await startServer((req, res) => {
    if (req.url === '/anim.json') {
      const payload = makeValidLottie({
        assets: [
          { id: 'img_ok', u: 'images/', p: 'ok.png', e: 0 },
          { id: 'img_html', u: 'images/', p: 'evil.png', e: 0 }
        ]
      });
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(payload));
      return;
    }
    if (req.url === '/images/ok.png') {
      res.writeHead(200, { 'Content-Type': 'image/png' });
      res.end(SAMPLE_PNG);
      return;
    }
    if (req.url === '/images/evil.png') {
      res.writeHead(200, { 'Content-Type': 'text/html' });
      res.end('<html>not an image</html>');
      return;
    }
    if (req.url === '/redirect-good') {
      res.writeHead(302, { Location: '/anim.json' });
      res.end();
      return;
    }
    if (req.url === '/redirect-file') {
      res.writeHead(302, { Location: 'file:///etc/passwd' });
      res.end();
      return;
    }
    if (req.url === '/huge.json') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end('x'.repeat(2048));
      return;
    }
    if (req.url === '/slow.json') {
      setTimeout(() => {
        if (!res.writableEnded) {
          res.writeHead(200, { 'Content-Type': 'application/json' });
          res.end(JSON.stringify(makeValidLottie()));
        }
      }, 400);
      return;
    }
    res.writeHead(404);
    res.end();
  });

  try {
    // 默认配置下拒绝回环、内网、链路本地地址与 DNS 私网解析，以及重定向到私网地址
    const blockedLoopback = await lottie.loadLottieFromUrl(`${srv.url}/anim.json`);
    assert.equal(blockedLoopback.success, false);
    assert.equal(blockedLoopback.code, 'BLOCKED_HOST');

    const blockedMeta = await lottie.loadLottieFromUrl('http://169.254.169.254/latest/meta-data/a.json');
    assert.equal(blockedMeta.success, false);
    assert.equal(blockedMeta.code, 'BLOCKED_HOST');

    const blockedDnsRebind = await lottie.loadLottieFromUrl('https://rebind.example.com/anim.json', {
      lookupImpl: async () => [{ address: '127.0.0.1', family: 4 }],
      fetchImpl: async () => {
        throw new Error('fetch should not be called for blocked DNS IP');
      }
    });
    assert.equal(blockedDnsRebind.success, false);
    assert.equal(blockedDnsRebind.code, 'BLOCKED_HOST');

    const blockedRedirect = await lottie.loadLottieFromUrl('https://public.example.com/anim.json', {
      lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }],
      fetchImpl: async () => ({
        status: 302,
        headers: new Headers({ location: 'http://169.254.169.254/latest/meta-data/' })
      })
    });
    assert.equal(blockedRedirect.success, false);
    assert.equal(blockedRedirect.code, 'BLOCKED_HOST');

    const localOpts = { allowPrivateNetwork: true };
    const ok = await lottie.loadLottieFromUrl(`${srv.url}/redirect-good`, localOpts);
    assert.equal(ok.success, true);
    assert.equal(ok.data.assets[0].e, 1);
    assert.ok(ok.data.assets[0].p.startsWith('data:image/png;base64,'));
    assert.equal(ok.data.assets[1].p, '');
    assert.deepEqual(ok.missingAssets, ['images/evil.png']);

    const badProto = await lottie.loadLottieFromUrl('file:///etc/passwd');
    assert.equal(badProto.success, false);

    const badRedirect = await lottie.loadLottieFromUrl(`${srv.url}/redirect-file`, localOpts);
    assert.equal(badRedirect.success, false);
    assert.match(badRedirect.message, /协议/);

    const huge = await lottie.loadLottieFromUrl(`${srv.url}/huge.json`, { ...localOpts, maxJsonBytes: 512 });
    assert.equal(huge.success, false);
    assert.match(huge.message, /超出限制/);

    const timedOut = await lottie.loadLottieFromUrl(`${srv.url}/slow.json`, { ...localOpts, timeoutMs: 60 });
    assert.equal(timedOut.success, false);
    assert.equal(timedOut.message, 'timeout');

    const controller = new AbortController();
    setTimeout(() => controller.abort(), 40);
    const aborted = await lottie.loadLottieFromUrl(`${srv.url}/slow.json`, { ...localOpts, signal: controller.signal });
    assert.equal(aborted.success, false);
    assert.equal(aborted.aborted, true);

    // 浏览器 fetch 遇 CORS 报错时自动回退到 Node 请求
    const fallbackRes = await lottie.loadLottieFromUrl(`${srv.url}/anim.json`, {
      ...localOpts,
      fetchImpl: async () => {
        throw new TypeError('Failed to fetch');
      }
    });
    assert.equal(fallbackRes.success, true);
    assert.equal(fallbackRes.data.assets[0].e, 1);

    // 浏览器 fetch 正常返回时直接生效并校验体积上限
    const mockBody = JSON.stringify(makeValidLottie());
    const publicLookup = async () => [{ address: '93.184.216.34', family: 4 }];
    const fetchOk = await lottie.loadLottieFromUrl('https://example.com/mock.json', {
      lookupImpl: publicLookup,
      fetchImpl: async (u) => ({
        status: 200,
        url: u,
        headers: new Headers({ 'content-type': 'application/json' }),
        arrayBuffer: async () => Buffer.from(mockBody)
      })
    });
    assert.equal(fetchOk.success, true);

    const fetchTooLarge = await lottie.loadLottieFromUrl('https://example.com/mock.json', {
      maxJsonBytes: 10,
      lookupImpl: publicLookup,
      fetchImpl: async (u) => ({
        status: 200,
        url: u,
        headers: new Headers({ 'content-type': 'application/json' }),
        arrayBuffer: async () => Buffer.from(mockBody)
      })
    });
    assert.equal(fetchTooLarge.success, false);
    assert.match(fetchTooLarge.message, /超出限制/);
  } finally {
    await srv.close();
  }
});
