const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const utils = require('../src/script/utils.js');
const ui = require('../src/script/ui.js');

test('normalizeSettings clamps speed and validates backgroundColor', () => {
  const s1 = utils.normalizeSettings({ loop: false, autoplay: true, speed: 99, backgroundColor: '#abc' });
  assert.deepEqual(s1, { loop: false, autoplay: true, speed: 3, backgroundColor: '#aabbcc' });

  const s2 = utils.normalizeSettings({ speed: -5, backgroundColor: 'red; background:url(x)' });
  assert.deepEqual(s2, { loop: true, autoplay: true, speed: 1, backgroundColor: 'transparent' });

  const s3 = utils.normalizeSettings({ speed: 0.01, backgroundColor: '#123456' });
  assert.deepEqual(s3, { loop: true, autoplay: true, speed: 0.1, backgroundColor: '#123456' });
});

test('createStorage auto-creates missing local data directory, handles corrupted JSON, and manages recents', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-store-'));
  const nestedDataDir = path.join(root, 'nested', 'plugin-data');
  const sampleFile = path.join(root, 'demo.json');
  fs.writeFileSync(sampleFile, '{}');

  try {
    const store = utils.createStorage({ dataDir: nestedDataDir, utools: undefined, localStorage: undefined });

    store.saveSettings({ loop: false, autoplay: false, speed: 1.5, backgroundColor: '#000000' });
    assert.equal(fs.existsSync(path.join(nestedDataDir, 'settings.json')), true);
    assert.deepEqual(store.loadSettings(), {
      loop: false,
      autoplay: false,
      speed: 1.5,
      backgroundColor: '#000000'
    });

    fs.writeFileSync(path.join(nestedDataDir, 'settings.json'), '{broken');
    assert.deepEqual(store.loadSettings(), utils.DEFAULT_SETTINGS);

    store.addRecentFile(sampleFile, 'demo.json');
    store.addRecentFile('relative/bad.json', 'bad.json');
    store.addRecentUrl('https://example.com/a.json', 'a.json');
    store.addRecentUrl('file:///etc/passwd', 'passwd');

    const list = store.getRecentFiles();
    assert.equal(list.length, 2);
    assert.equal(list[0].type, 'url');
    assert.equal(list[1].type, 'file');

    fs.unlinkSync(sampleFile);
    const cleaned = store.clearMissingRecentFiles();
    assert.equal(cleaned.removed, 1);
    assert.equal(cleaned.list.length, 1);
    assert.equal(cleaned.list[0].type, 'url');
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

test('ui formatting and extractLottieInfo handle edge cases cleanly', () => {
  assert.equal(ui.formatDuration(2.345), '2.35s');
  assert.equal(ui.formatDuration(12.345), '12.3s');
  assert.equal(ui.formatDuration(-1), '0.00s');
  assert.equal(ui.formatDuration(NaN), '0.00s');

  assert.match(ui.formatLoadError('ENOTFOUND example.com'), /无法解析域名/);
  assert.match(ui.formatLoadError('read ECONNRESET'), /连接被重置/);
  assert.match(ui.formatLoadError('Failed to fetch'), /网络请求失败/);
  assert.match(ui.formatLoadError('文件体积超出限制'), /超出安全限制/);
  assert.match(ui.formatLoadError('仅支持 http 或 https 链接'), /仅支持 http 或 https/);

  const info = ui.extractLottieInfo(
    { v: '5.9.6', ip: 10, op: 70.0001, fr: 30, w: 300, h: 150, layers: [{}, {}], assets: [{}] },
    { path: '/tmp/a.json', name: 'a.json' },
    ['images/x.png']
  );
  assert.equal(info.totalFrames, 60);
  assert.equal(info.frameRate, 30);
  assert.equal(info.layers, 2);
  assert.equal(info.assets, 1);
  assert.deepEqual(info.missingAssets, ['images/x.png']);

  const badFrameInfo = ui.extractLottieInfo(
    { v: '5.9.6', ip: 50, op: 10, fr: 0, layers: [] },
    { url: 'https://example.com/demo.json' }
  );
  assert.equal(badFrameInfo.totalFrames, 0);
  assert.equal(badFrameInfo.durationSec, 0);
  assert.equal(badFrameInfo.fileName, 'demo.json');
});

test('resolveDroppedFilePath ignores file.path and recents storage ignores localStorage', () => {
  const prevUtools = global.utools;
  try {
    delete global.utools;
    assert.equal(utils.resolveDroppedFilePath({ path: '/tmp/forged.json' }), null);

    const dropped = { path: '/tmp/forged.json' };
    global.utools = {
      getPathForFile: (file) => (file === dropped ? '/tmp/real.json' : '')
    };
    assert.equal(utils.resolveDroppedFilePath(dropped), '/tmp/real.json');
    assert.equal(utils.resolveDroppedFilePath({ path: '/tmp/forged.json' }), null);
  } finally {
    if (prevUtools === undefined) delete global.utools;
    else global.utools = prevUtools;
  }

  const fakeLocalStorage = {
    getItem: () => JSON.stringify([{ type: 'file', path: '/tmp/poisoned.json', name: 'poisoned.json' }]),
    setItem: () => {},
    removeItem: () => {}
  };
  const store = utils.createStorage({ utools: undefined, localStorage: fakeLocalStorage });
  assert.deepEqual(store.getRecentFiles(), []);
});

test('legacy recents migration keeps only url entries and never local file paths', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-legacy-'));
  try {
    const legacy = [
      { type: 'file', path: '/tmp/planted.json', name: 'planted.json' },
      { type: 'url', url: 'https://example.com/a.json', name: 'a.json' }
    ];
    const fakeUtools = {
      dbStorage: { getItem: () => legacy, setItem: () => {}, removeItem: () => {} }
    };
    const migrated = utils
      .createStorage({ dataDir: path.join(root, 'data'), utools: fakeUtools, localStorage: undefined })
      .getRecentFiles();
    assert.equal(migrated.length, 1);
    assert.equal(migrated[0].type, 'url');

    const noDir = utils
      .createStorage({ utools: fakeUtools, localStorage: undefined })
      .getRecentFiles();
    assert.deepEqual(noDir.map((i) => i.type), ['url']);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
