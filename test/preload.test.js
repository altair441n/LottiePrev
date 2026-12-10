const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('preload exposes frozen services, enforces path authorization, and buffers onPluginEnter', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-preload-'));
  const dataDir = path.join(tmpDir, 'plugin-data');
  const allowedJson = path.join(tmpDir, 'allowed.json');
  const unauthorizedJson = path.join(tmpDir, 'secret.json');
  const sample = JSON.stringify({ v: '5.9.6', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] });
  fs.writeFileSync(allowedJson, sample);
  fs.writeFileSync(unauthorizedJson, sample);

  let enterCb = null;
  let outCb = null;
  let shownInFolder = null;
  let blurredSubInput = false;

  const prevWindow = global.window;
  const prevUtools = global.utools;

  global.window = {};
  global.utools = {
    getPluginLocalDataPath: () => dataDir,
    showOpenDialog: () => [allowedJson],
    shellShowItemInFolder: (p) => { shownInFolder = p; },
    copyText: () => {},
    isDarkColors: () => true,
    isMacOS: () => true,
    subInputBlur: () => { blurredSubInput = true; },
    onPluginEnter: (cb) => { enterCb = cb; },
    onPluginOut: (cb) => { outCb = cb; }
  };

  try {
    delete require.cache[require.resolve('../src/preload.js')];
    require('../src/preload.js');

    const services = global.window.services;
    assert.ok(services);
    assert.equal(Object.isFrozen(services), true);
    assert.equal(services.fileExists, undefined);
    assert.equal(services.showLoading, undefined);
    assert.equal(services.addRecentFile, undefined);

    // 未授权路径被拦截，伪造普通对象调用拖放接口也被拦截
    const denied = services.loadLottieFile(unauthorizedJson);
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'UNAUTHORIZED');
    assert.equal(services.showInFolder(unauthorizedJson), false);

    const forgedDrop = services.loadDroppedLottieFile({ path: unauthorizedJson, name: 'secret.json' });
    assert.equal(forgedDrop.success, false);
    assert.equal(forgedDrop.code, 'INVALID_FILE');

    // 通过 showOpenDialog 授权后可加载并打开所在目录
    const picked = services.openFileDialog();
    assert.equal(picked, allowedJson);
    const loaded = services.loadLottieFile(picked);
    assert.equal(loaded.success, true);
    assert.equal(services.showInFolder(picked), true);
    assert.equal(shownInFolder, allowedJson);
    assert.equal(services.subInputBlur(), true);
    assert.equal(blurredSubInput, true);

    // onPluginEnter 提前触发时先缓冲并自动授权
    const enterFile = path.join(tmpDir, 'entered.json');
    fs.writeFileSync(enterFile, sample);
    enterCb({
      code: 'lottie_preview_file',
      type: 'files',
      payload: [{ isFile: true, path: enterFile }]
    });

    let receivedEnter = null;
    services.onPluginEnter((enter) => {
      receivedEnter = enter;
    });
    assert.equal(receivedEnter.payload[0].path, enterFile);
    assert.equal(services.loadLottieFile(enterFile).success, true);

    let receivedOut = null;
    services.onPluginOut((isKill) => { receivedOut = isKill; });
    outCb(true);
    assert.equal(receivedOut, true);
  } finally {
    delete require.cache[require.resolve('../src/preload.js')];
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
    if (prevUtools === undefined) delete global.utools;
    else global.utools = prevUtools;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
