const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

test('preload exposes frozen services, enforces path authorization, blocks private URLs, and buffers onPluginEnter', async () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'lottieprev-preload-'));
  const dataDir = path.join(tmpDir, 'plugin-data');
  const allowedJson = path.join(tmpDir, 'allowed.json');
  const unauthorizedJson = path.join(tmpDir, 'secret.json');
  const sample = JSON.stringify({ v: '5.9.6', fr: 30, ip: 0, op: 30, w: 100, h: 100, layers: [] });
  fs.writeFileSync(allowedJson, sample);
  fs.writeFileSync(unauthorizedJson, sample);

  let enterCb = null;
  let outCb = null;
  let dropCaptureCb = null;
  let shownInFolder = null;
  let blurredSubInput = false;

  const prevWindow = global.window;
  const prevUtools = global.utools;

  global.window = {
    addEventListener: (type, handler, capture) => {
      if (type === 'drop' && capture === true) {
        dropCaptureCb = handler;
      }
    }
  };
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

    // 未授权路径被拦截，伪造普通对象或带 Symbol.toStringTag 的假 File 均无法扩权
    const denied = services.loadLottieFile(unauthorizedJson);
    assert.equal(denied.success, false);
    assert.equal(denied.code, 'UNAUTHORIZED');
    assert.equal(services.showInFolder(unauthorizedJson), false);

    const forgedDrop = services.loadDroppedLottieFile({ path: unauthorizedJson, name: 'secret.json' });
    assert.equal(forgedDrop.success, false);
    assert.equal(forgedDrop.code, 'INVALID_FILE');

    const forgedTaggedFile = {
      [Symbol.toStringTag]: 'File',
      path: unauthorizedJson,
      name: 'secret.json'
    };
    const forgedTaggedDrop = services.loadDroppedLottieFile(forgedTaggedFile);
    assert.equal(forgedTaggedDrop.success, false);
    assert.equal(forgedTaggedDrop.code, 'NO_LOCAL_PATH');
    assert.equal(services.loadLottieFile(unauthorizedJson).code, 'UNAUTHORIZED');
    assert.equal(services.showInFolder(unauthorizedJson), false);

    // 未经可信 drop 事件直接调用 loadDroppedLottieFile 无法自行扩权
    const droppedJson = path.join(tmpDir, 'dropped.json');
    fs.writeFileSync(droppedJson, sample);
    const nativeDroppedFile = { [Symbol.toStringTag]: 'File', name: 'dropped.json' };
    global.utools.getPathForFile = (file) => (file === nativeDroppedFile ? droppedJson : '');

    assert.equal(typeof dropCaptureCb, 'function');
    assert.equal(services.loadDroppedLottieFile(nativeDroppedFile).code, 'UNAUTHORIZED');

    // 伪造合成 drop（isTrusted: false）或落在预览区外均不授权
    dropCaptureCb({
      isTrusted: false,
      target: { closest: (sel) => (sel === '#lottieContainer' ? {} : null) },
      dataTransfer: { files: [nativeDroppedFile] }
    });
    assert.equal(services.loadDroppedLottieFile(nativeDroppedFile).code, 'UNAUTHORIZED');

    dropCaptureCb({
      isTrusted: true,
      target: { closest: () => null },
      dataTransfer: { files: [nativeDroppedFile] }
    });
    assert.equal(services.loadDroppedLottieFile(nativeDroppedFile).code, 'UNAUTHORIZED');

    // 仅当原生可信 drop 落在 #lottieContainer 且 getPathForFile 返回真实路径时才授权，支持路径展示、打开目录与最近打开
    dropCaptureCb({
      isTrusted: true,
      target: { closest: (sel) => (sel === '#lottieContainer' ? {} : null) },
      dataTransfer: { files: [nativeDroppedFile] }
    });
    const dropRes = services.loadDroppedLottieFile(nativeDroppedFile);
    assert.equal(dropRes.success, true);
    assert.equal(dropRes.fileName, 'dropped.json');
    assert.equal(dropRes.filePath, droppedJson);
    assert.equal(services.showInFolder(droppedJson), true);
    assert.equal(shownInFolder, droppedJson);
    assert.equal(services.getRecentFiles().some((item) => item.type === 'file' && item.path === droppedJson), true);
    delete global.utools.getPathForFile;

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

    // preload 的 loadLottieFromUrl 不接受外部选项放行私网/回环地址
    const ssrfLoopback = await services.loadLottieFromUrl('http://127.0.0.1:8080/a.json', { allowPrivateNetwork: true });
    assert.equal(ssrfLoopback.success, false);
    assert.equal(ssrfLoopback.code, 'BLOCKED_HOST');

    const ssrfMetadata = await services.loadLottieFromUrl('http://169.254.169.254/latest/meta-data/a.json');
    assert.equal(ssrfMetadata.success, false);
    assert.equal(ssrfMetadata.code, 'BLOCKED_HOST');
  } finally {
    delete require.cache[require.resolve('../src/preload.js')];
    if (prevWindow === undefined) delete global.window;
    else global.window = prevWindow;
    if (prevUtools === undefined) delete global.utools;
    else global.utools = prevUtools;
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
