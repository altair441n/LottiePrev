const security = require('./script/security.js');
const utils = require('./script/utils.js');
const lottie = require('./script/lottie.js');

const authorizer = security.createPathAuthorizer();
let activeRemoteController = null;
let pluginEnterHandler = null;
let pendingPluginEnter = null;
let pluginOutHandler = null;

function seedAuthorizedRecents() {
  const list = utils.getRecentFiles();
  for (const item of list) {
    if (item && item.type === 'file' && item.path) {
      authorizer.authorize(item.path);
    }
  }
  return list;
}

function cancelActiveRemoteLoad() {
  if (activeRemoteController) {
    activeRemoteController.abort();
    activeRemoteController = null;
  }
}

function authorizePluginEnterPayload(enter) {
  if (
    enter &&
    enter.code === 'lottie_preview_file' &&
    enter.type === 'files' &&
    Array.isArray(enter.payload) &&
    enter.payload.length > 0 &&
    enter.payload[0] &&
    enter.payload[0].isFile
  ) {
    authorizer.authorize(enter.payload[0].path);
  }
}

if (typeof utools !== 'undefined') {
  utools.onPluginEnter((enter) => {
    authorizePluginEnterPayload(enter);
    if (pluginEnterHandler) {
      pluginEnterHandler(enter);
    } else {
      pendingPluginEnter = enter;
    }
  });

  utools.onPluginOut((isKill) => {
    if (isKill) cancelActiveRemoteLoad();
    if (pluginOutHandler) pluginOutHandler(isKill);
  });
}

seedAuthorizedRecents();

function openFileDialog() {
  const filePath = utils.openFileDialog();
  if (!filePath) return null;
  return authorizer.authorize(filePath);
}

function loadAuthorizedLottieFile(filePath) {
  const checked = security.normalizeLocalJsonPath(filePath);
  if (!checked.ok) {
    return { success: false, code: 'INVALID_PATH', message: checked.message };
  }
  if (!authorizer.isAuthorized(checked.path)) {
    return { success: false, code: 'UNAUTHORIZED', message: '未授权的文件路径' };
  }

  cancelActiveRemoteLoad();
  const result = lottie.loadLottieFile(checked.path);
  if (result.success) {
    utils.addRecentFile(result.filePath, result.fileName);
  } else if (result.code === 'NOT_FOUND') {
    utils.removeRecentItem({ type: 'file', path: checked.path });
    authorizer.revoke(checked.path);
  }
  return result;
}

function loadDroppedLottieFile(file) {
  if (Object.prototype.toString.call(file) !== '[object File]') {
    return { success: false, code: 'INVALID_FILE', message: '无效的拖放文件' };
  }
  const filePath = utils.resolveDroppedFilePath(file);
  if (!filePath) {
    return { success: false, code: 'NO_LOCAL_PATH', message: '无法获取拖放文件的本地路径' };
  }
  const authorized = authorizer.authorize(filePath);
  if (!authorized) {
    return { success: false, code: 'INVALID_PATH', message: '请选择有效的 Lottie JSON 文件' };
  }
  return loadAuthorizedLottieFile(authorized);
}

async function loadLottieFromUrl(url) {
  cancelActiveRemoteLoad();
  const controller = new AbortController();
  activeRemoteController = controller;

  try {
    const result = await lottie.loadLottieFromUrl(url, { signal: controller.signal });
    if (activeRemoteController === controller) {
      activeRemoteController = null;
    }
    if (result.success) {
      utils.addRecentUrl(result.fileUrl, result.fileName);
    }
    return result;
  } catch (error) {
    if (activeRemoteController === controller) {
      activeRemoteController = null;
    }
    return { success: false, message: (error && error.message) || '加载失败' };
  }
}

function getRecentFiles() {
  const list = seedAuthorizedRecents();
  return list.map((item) => ({
    ...item,
    exists: item.type === 'url' ? true : utils.fileExistsAsRegularFile(item.path)
  }));
}

function showInFolder(filePath) {
  const checked = security.normalizeLocalJsonPath(filePath);
  if (!checked.ok || !authorizer.isAuthorized(checked.path)) {
    return false;
  }
  return utils.showInFolder(checked.path);
}

function onPluginEnter(callback) {
  pluginEnterHandler = typeof callback === 'function' ? callback : null;
  if (pluginEnterHandler && pendingPluginEnter) {
    const enter = pendingPluginEnter;
    pendingPluginEnter = null;
    pluginEnterHandler(enter);
  }
}

function onPluginOut(callback) {
  pluginOutHandler = typeof callback === 'function' ? callback : null;
}

function subInputBlur() {
  if (typeof utools !== 'undefined' && typeof utools.subInputBlur === 'function') {
    utools.subInputBlur();
    return true;
  }
  return false;
}

window.services = Object.freeze({
  openFileDialog,
  loadLottieFile: loadAuthorizedLottieFile,
  loadDroppedLottieFile,
  loadLottieFromUrl,
  cancelPendingLoad: cancelActiveRemoteLoad,
  loadSettings: utils.loadSettings,
  saveSettings: utils.saveSettings,
  getRecentFiles,
  removeRecentItem: utils.removeRecentItem,
  clearRecentFiles: utils.clearRecentFiles,
  clearMissingRecentFiles: utils.clearMissingRecentFiles,
  copyText: utils.copyText,
  showInFolder,
  isDarkColors: utils.isDarkColors,
  isMacOS: utils.isMacOS,
  subInputBlur,
  onPluginEnter,
  onPluginOut
});
