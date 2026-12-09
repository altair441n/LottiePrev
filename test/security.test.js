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

test('createPathAuthorizer only permits explicitly authorized normalized paths', () => {
  const auth = security.createPathAuthorizer();
  assert.equal(auth.isAuthorized('/tmp/a.json'), false);

  const authorized = auth.authorize('/tmp/a.json');
  assert.equal(authorized, path.resolve('/tmp/a.json'));
  assert.equal(auth.isAuthorized('/tmp/a.json'), true);
  assert.equal(auth.isAuthorized('/tmp/b.json'), false);

  auth.revoke('/tmp/a.json');
  assert.equal(auth.isAuthorized('/tmp/a.json'), false);
  assert.equal(auth.authorize('relative.json'), null);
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

test('validateHttpUrl allows only http/https with valid hostname', () => {
  assert.equal(security.validateHttpUrl('https://example.com/a.json').ok, true);
  assert.equal(security.validateHttpUrl('http://127.0.0.1:8080/a.json?x=1').ok, true);

  for (const bad of [
    '',
    'not-a-url',
    'file:///etc/passwd',
    'ftp://example.com/a.json',
    'javascript:alert(1)',
    'data:application/json,{}',
    'https://example.com/a.json\r\nX-Inject: 1'
  ]) {
    assert.equal(security.validateHttpUrl(bad).ok, false, `expected rejected: ${bad}`);
  }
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
