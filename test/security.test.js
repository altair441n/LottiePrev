const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const security = require('../src/script/security.js');

test('normalizeLocalJsonPath accepts valid absolute json paths and rejects unsafe ones', () => {
  const valid = security.normalizeLocalJsonPath('/tmp/demo/anim.json');
  assert.equal(valid.ok, true);
  assert.equal(valid.path, path.resolve('/tmp/demo/anim.json'));

  const cases = [
    '',
    '   ',
    null,
    '/',
    '///',
    'C:\\',
    '\\\\server\\share',
    'relative/anim.json',
    './anim.json',
    '/tmp/../etc/passwd.json',
    '/tmp/demo/anim.txt',
    '/tmp/demo/anim.json\0.png'
  ];

  for (const input of cases) {
    const res = security.normalizeLocalJsonPath(input);
    assert.equal(res.ok, false, `expected rejected: ${String(input)}`);
  }
});

test('createPathAuthorizer only permits explicitly authorized normalized paths and rejects plugin temp dir by default', () => {
  const prevUtools = global.utools;
  global.utools = { getPluginTempPath: () => '/tmp/utools-plugin-temp' };
  try {
    const auth = security.createPathAuthorizer();
    assert.equal(auth.isAuthorized('/tmp/a.json'), false);
    assert.equal(auth.isAuthorized('/tmp/utools-plugin-temp/unlisted.json'), false);

    const authorized = auth.authorize('/tmp/a.json');
    assert.equal(authorized, path.resolve('/tmp/a.json'));
    assert.equal(auth.isAuthorized('/tmp/a.json'), true);
    assert.equal(auth.isAuthorized('/tmp/b.json'), false);

    auth.revoke('/tmp/a.json');
    assert.equal(auth.isAuthorized('/tmp/a.json'), false);
    assert.equal(auth.authorize('relative.json'), null);
  } finally {
    if (prevUtools === undefined) delete global.utools;
    else global.utools = prevUtools;
  }
});

test('resolveContainedAssetPath allows sibling/subdir images and blocks traversal, symlinks, and bad extensions', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-sec-'));
  const outsideDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-out-'));
  try {
    const imgDir = path.join(tmpDir, 'images');
    fs.mkdirSync(imgDir);
    const validPng = path.join(imgDir, 'pic.png');
    fs.writeFileSync(validPng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const txtFile = path.join(imgDir, 'note.txt');
    fs.writeFileSync(txtFile, 'secret');

    const outsidePng = path.join(outsideDir, 'secret.png');
    fs.writeFileSync(outsidePng, Buffer.from([0x89, 0x50, 0x4e, 0x47]));

    const symlinkPng = path.join(imgDir, 'link.png');
    fs.symlinkSync(outsidePng, symlinkPng);

    const okRes = security.resolveContainedAssetPath(tmpDir, 'images/', 'pic.png');
    assert.equal(okRes.ok, true);
    assert.equal(okRes.ext, '.png');

    assert.equal(security.resolveContainedAssetPath(tmpDir, '../', path.basename(outsideDir) + '/secret.png').ok, false);
    assert.equal(security.resolveContainedAssetPath(tmpDir, '', outsidePng).ok, false);
    assert.equal(security.resolveContainedAssetPath(tmpDir, 'images/', 'note.txt').ok, false);
    assert.equal(security.resolveContainedAssetPath(tmpDir, 'images/', 'link.png').ok, false);
    assert.equal(security.resolveContainedAssetPath(tmpDir, 'file:///', 'etc/passwd').ok, false);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
    fs.rmSync(outsideDir, { recursive: true, force: true });
  }
});

test('validateHttpUrl allows public http/https and rejects unsafe schemes and loopback/private/link-local hosts', () => {
  assert.equal(security.validateHttpUrl('https://example.com/a.json').ok, true);
  assert.equal(security.validateHttpUrl('https://1.1.1.1/a.json').ok, true);
  assert.equal(security.validateHttpUrl('http://127.0.0.1:8080/a.json?x=1', { allowPrivateNetwork: true }).ok, true);

  for (const bad of [
    '',
    'not-a-url',
    'file:///etc/passwd',
    'ftp://example.com/a.json',
    'javascript:alert(1)',
    'data:application/json,{}',
    'https://example.com/a.json\r\nX-Inject: 1',
    'http://127.0.0.1:8080/a.json',
    'http://0.0.0.0/a.json',
    'http://2130706433/a.json',
    'http://0x7f000001/a.json',
    'http://localhost/a.json',
    'http://localhost./a.json',
    'http://sub.localhost/a.json',
    'http://printer.local/a.json',
    'http://metadata.internal/a.json',
    'http://intranet/a.json',
    'http://10.0.0.1/a.json',
    'http://100.64.0.1/a.json',
    'http://169.254.169.254/latest/meta-data/',
    'http://172.16.0.1/a.json',
    'http://192.168.1.1/a.json',
    'http://[::1]/a.json',
    'http://[::ffff:127.0.0.1]/a.json',
    'http://[::ffff:169.254.169.254]/a.json',
    'http://[fe80::1]/a.json',
    'http://[fc00::1]/a.json',
    'http://[fd12:3456::1]/a.json'
  ]) {
    assert.equal(security.validateHttpUrl(bad).ok, false, `expected rejected: ${bad}`);
  }
});

test('resolveAndValidatePublicHost rejects domains resolving to private/loopback/link-local IPs', async () => {
  const okRes = await security.resolveAndValidatePublicHost('cdn.example.com', {
    lookupImpl: async () => [{ address: '93.184.216.34', family: 4 }]
  });
  assert.equal(okRes.ok, true);
  assert.equal(okRes.address, '93.184.216.34');

  for (const ip of ['127.0.0.1', '10.0.0.8', '172.16.5.4', '192.168.0.1', '169.254.169.254', '::1', 'fe80::1', 'fc00::1', '::ffff:127.0.0.1']) {
    const blocked = await security.resolveAndValidatePublicHost('rebind.example.com', {
      lookupImpl: async () => [{ address: ip, family: ip.includes(':') ? 6 : 4 }]
    });
    assert.equal(blocked.ok, false, `expected DNS IP rejected: ${ip}`);
    assert.equal(blocked.code, 'BLOCKED_HOST');
  }

  // 多条解析记录中只要有一条是私网 IP 即拒绝
  const mixed = await security.resolveAndValidatePublicHost('mixed.example.com', {
    lookupImpl: async () => [
      { address: '93.184.216.34', family: 4 },
      { address: '169.254.169.254', family: 4 }
    ]
  });
  assert.equal(mixed.ok, false);
  assert.equal(mixed.code, 'BLOCKED_HOST');
});

test('resolveSafeImageMime whitelists image MIME types and rejects HTML/script', () => {
  assert.equal(security.resolveSafeImageMime('image/png; charset=utf-8', '.png'), 'image/png');
  assert.equal(security.resolveSafeImageMime('application/octet-stream', '.webp'), 'image/webp');
  assert.equal(security.resolveSafeImageMime('', '.jpg'), 'image/jpeg');
  assert.equal(security.resolveSafeImageMime('text/html', '.png'), null);
  assert.equal(security.resolveSafeImageMime('application/javascript', '.png'), null);
  assert.equal(security.resolveSafeImageMime('', '.exe'), null);
});

test('stripLottieExpressions removes string expressions on animated properties without touching numeric/array x', () => {
  const payload = {
    v: '5.9.6',
    layers: [
      {
        ks: {
          o: { a: 0, k: 100, x: 'var $bm_rt = alert(1);' },
          p: {
            a: 1,
            k: [
              { i: { x: [0.5], y: [1] }, o: { x: [0.5], y: [0] }, t: 0, s: [0, 0] }
            ],
            x: 'time * 10'
          }
        },
        custom: { x: 'keep-non-property-string' }
      }
    ]
  };

  security.stripLottieExpressions(payload);
  assert.equal('x' in payload.layers[0].ks.o, false);
  assert.equal('x' in payload.layers[0].ks.p, false);
  assert.deepEqual(payload.layers[0].ks.p.k[0].i.x, [0.5]);
  assert.equal(payload.layers[0].custom.x, 'keep-non-property-string');
});
