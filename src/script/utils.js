const fs = require('fs');
const path = require('path');
const { normalizeLocalJsonPath, validateHttpUrl } = require('./security.js');

const SETTINGS_KEY = 'lottieprev.settings';
const RECENTS_KEY = 'lottieprev.recents';
const SETTINGS_FILE_NAME = 'settings.json';
const RECENTS_FILE_NAME = 'recents.json';
const MAX_RECENTS = 8;
const MIN_SPEED = 0.1;
const MAX_SPEED = 3.0;

const DEFAULT_SETTINGS = Object.freeze({
  loop: true,
  autoplay: true,
  speed: 1,
  backgroundColor: 'transparent'
});

function clampSpeed(value) {
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) return DEFAULT_SETTINGS.speed;
  const clamped = Math.min(MAX_SPEED, Math.max(MIN_SPEED, num));
  return Math.round(clamped * 10) / 10;
}

function normalizeBackgroundColor(value) {
  if (typeof value !== 'string') return 'transparent';
  const raw = value.trim();
  if (!raw || raw === 'transparent' || raw === 'checkerboard') return 'transparent';
  if (/^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  if (/^#[0-9a-fA-F]{3}$/.test(raw)) {
    const r = raw[1];
    const g = raw[2];
    const b = raw[3];
    return `#${r}${r}${g}${g}${b}${b}`;
  }
  return 'transparent';
}

function normalizeSettings(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) {
    return { ...DEFAULT_SETTINGS };
  }
  return {
    loop: saved.loop !== false,
    autoplay: saved.autoplay !== false,
    speed: clampSpeed(saved.speed),
    backgroundColor: normalizeBackgroundColor(saved.backgroundColor)
  };
}

function serializeSettings(settings) {
  const source = settings && typeof settings === 'object' ? settings : {};
  return {
    loop: !!source.loop,
    autoplay: !!source.autoplay,
    speed: clampSpeed(source.speed),
    backgroundColor: normalizeBackgroundColor(source.backgroundColor)
  };
}

function normalizeRecentItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.type === 'url' || (item.url && !item.path)) {
    const checkedUrl = validateHttpUrl(item.url);
    if (!checkedUrl.ok) return null;
    const rawName = typeof item.name === 'string' && item.name.trim()
      ? item.name.trim()
      : checkedUrl.parsed.pathname.split('/').pop() || 'animation.json';
    return {
      type: 'url',
      url: checkedUrl.url,
      name: rawName,
      openedAt: Number.isFinite(Number(item.openedAt)) ? Number(item.openedAt) : null
    };
  }

  const checkedPath = normalizeLocalJsonPath(item.path);
  if (!checkedPath.ok) return null;
  const rawName = typeof item.name === 'string' && item.name.trim()
    ? item.name.trim()
    : path.basename(checkedPath.path);
  return {
    type: 'file',
    path: checkedPath.path,
    name: rawName,
    openedAt: Number.isFinite(Number(item.openedAt)) ? Number(item.openedAt) : null
  };
}

function normalizeRecentList(list) {
  if (!Array.isArray(list)) return [];
  const seen = new Set();
  const out = [];
  for (const item of list) {
    const normalized = normalizeRecentItem(item);
    if (!normalized) continue;
    const id = recentIdentity(normalized);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push(normalized);
    if (out.length >= MAX_RECENTS) break;
  }
  return out;
}

function recentIdentity(item) {
  if (!item) return '';
  if (item.type === 'url') return `url:${item.url}`;
  return `file:${item.path}`;
}

function fileExistsAsRegularFile(filePath) {
  const checked = normalizeLocalJsonPath(filePath);
  if (!checked.ok) return false;
  try {
    return fs.statSync(checked.path).isFile();
  } catch (e) {
    return false;
  }
}

function writeJsonFileSafe(filePath, data) {
  const dir = path.dirname(filePath);
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(filePath, JSON.stringify(data), 'utf8');
}

function createStorage(deps = {}) {
  const getUtools = () => {
    if (Object.prototype.hasOwnProperty.call(deps, 'utools')) return deps.utools;
    return typeof utools !== 'undefined' ? utools : undefined;
  };
  const getLocalStorage = () => {
    if (Object.prototype.hasOwnProperty.call(deps, 'localStorage')) return deps.localStorage;
    return typeof localStorage !== 'undefined' ? localStorage : undefined;
  };

  function storageGet(key, fallback, options = {}) {
    const allowLocalStorage = options.allowLocalStorage !== false;
    const u = getUtools();
    try {
      if (u && u.dbStorage) {
        const value = u.dbStorage.getItem(key);
        return value == null ? fallback : value;
      }
    } catch (e) {}
    if (!allowLocalStorage) return fallback;
    const ls = getLocalStorage();
    try {
      if (ls) {
        const raw = ls.getItem(key);
        return raw == null ? fallback : JSON.parse(raw);
      }
    } catch (e) {
      return fallback;
    }
    return fallback;
  }

  function storageSet(key, value, options = {}) {
    const allowLocalStorage = options.allowLocalStorage !== false;
    const u = getUtools();
    try {
      if (u && u.dbStorage) {
        u.dbStorage.setItem(key, value);
        return true;
      }
    } catch (e) {}
    if (!allowLocalStorage) return false;
    const ls = getLocalStorage();
    try {
      if (ls) {
        ls.setItem(key, JSON.stringify(value));
        return true;
      }
    } catch (e) {
      return false;
    }
    return false;
  }

  function deviceStorageKey(suffix) {
    const u = getUtools();
    try {
      if (u && typeof u.getNativeId === 'function') {
        return `${u.getNativeId()}/${suffix}`;
      }
    } catch (e) {}
    return `local/${suffix}`;
  }

  function pluginDataFile(fileName) {
    if (typeof deps.dataDir === 'string' && deps.dataDir) {
      return path.join(deps.dataDir, fileName);
    }
    const u = getUtools();
    try {
      if (!u || typeof u.getPluginLocalDataPath !== 'function') return '';
      const dir = u.getPluginLocalDataPath();
      if (!dir || typeof dir !== 'string') return '';
      return path.join(dir, fileName);
    } catch (e) {
      return '';
    }
  }

  function settingsFilePath() {
    return pluginDataFile(SETTINGS_FILE_NAME);
  }

  function recentsFilePath() {
    return pluginDataFile(RECENTS_FILE_NAME);
  }

  function removeDbStorageItem(key) {
    const u = getUtools();
    try {
      if (u && u.dbStorage && typeof u.dbStorage.removeItem === 'function') {
        u.dbStorage.removeItem(key);
      }
    } catch (e) {}
  }

  function removeStorageCopy(key) {
    removeDbStorageItem(key);
    const ls = getLocalStorage();
    try {
      if (ls) ls.removeItem(key);
    } catch (e) {}
  }

  function removeStoredSettingsKeys() {
    const deviceKey = deviceStorageKey(SETTINGS_KEY);
    if (deviceKey !== SETTINGS_KEY) removeStorageCopy(deviceKey);
    removeStorageCopy(SETTINGS_KEY);
  }

  function removeLegacyRecentKeys() {
    removeDbStorageItem(deviceStorageKey(RECENTS_KEY));
    removeDbStorageItem(RECENTS_KEY);
  }

  function readLegacySettings() {
    const deviceKey = deviceStorageKey(SETTINGS_KEY);
    let saved = storageGet(deviceKey, null);
    if (saved == null && deviceKey !== SETTINGS_KEY) {
      saved = storageGet(SETTINGS_KEY, null);
    }
    return normalizeSettings(saved);
  }

  function loadSettingsFromDb() {
    const key = deviceStorageKey(SETTINGS_KEY);
    const saved = storageGet(key, null);
    if (saved == null && key !== SETTINGS_KEY) {
      const legacy = storageGet(SETTINGS_KEY, null);
      if (legacy != null) {
        const normalized = normalizeSettings(legacy);
        if (storageSet(key, serializeSettings(normalized))) {
          removeStorageCopy(SETTINGS_KEY);
        }
        return normalized;
      }
    }
    if (saved != null && key !== SETTINGS_KEY) removeStorageCopy(SETTINGS_KEY);
    return normalizeSettings(saved);
  }

  function readSettingsFile(filePath) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('invalid settings');
    }
    return normalizeSettings(parsed);
  }

  function loadSettings() {
    const filePath = settingsFilePath();
    if (!filePath) return loadSettingsFromDb();

    try {
      if (!fs.existsSync(filePath)) {
        const migrated = readLegacySettings();
        writeJsonFileSafe(filePath, serializeSettings(migrated));
        removeStoredSettingsKeys();
        return migrated;
      }
    } catch (e) {
      return readLegacySettings();
    }

    try {
      const settings = readSettingsFile(filePath);
      removeStoredSettingsKeys();
      return settings;
    } catch (e) {
      return { ...DEFAULT_SETTINGS };
    }
  }

  function saveSettings(settings) {
    const payload = serializeSettings(settings);
    const filePath = settingsFilePath();
    if (!filePath) {
      const key = deviceStorageKey(SETTINGS_KEY);
      if (storageSet(key, payload) && key !== SETTINGS_KEY) {
        removeStorageCopy(SETTINGS_KEY);
      }
      return payload;
    }
    try {
      const existed = fs.existsSync(filePath);
      writeJsonFileSafe(filePath, payload);
      if (!existed) removeStoredSettingsKeys();
    } catch (e) {
      // 本地目录写入失败时保留旧记录，避免设置重新进入同步库
    }
    return payload;
  }

  // 同步库可被渲染层写入，旧数据只迁移网络链接，本地文件路径不进入授权来源
  function urlOnly(list) {
    return (Array.isArray(list) ? list : []).filter(
      (item) => item && typeof item === 'object' && (item.type === 'url' || (item.url && !item.path))
    );
  }

  function readLegacyRecents() {
    const deviceKey = deviceStorageKey(RECENTS_KEY);
    let list = storageGet(deviceKey, null, { allowLocalStorage: false });
    if (list == null) {
      const legacy = storageGet(RECENTS_KEY, null, { allowLocalStorage: false });
      list = Array.isArray(legacy) ? legacy : [];
    }
    return urlOnly(list);
  }

  function readRecentsFile(filePath) {
    const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
    if (!Array.isArray(parsed)) throw new Error('invalid recents');
    return parsed;
  }

  function getRecentFilesFromDb() {
    const key = deviceStorageKey(RECENTS_KEY);
    let list = storageGet(key, null, { allowLocalStorage: false });
    if (list == null) {
      const legacy = storageGet(RECENTS_KEY, [], { allowLocalStorage: false });
      list = Array.isArray(legacy) ? legacy : [];
      if (list.length) storageSet(key, list, { allowLocalStorage: false });
    }
    return normalizeRecentList(urlOnly(list));
  }

  function getRecentFiles() {
    const filePath = recentsFilePath();
    if (!filePath) return getRecentFilesFromDb();

    try {
      if (!fs.existsSync(filePath)) {
        const migrated = normalizeRecentList(readLegacyRecents());
        writeJsonFileSafe(filePath, migrated);
        removeLegacyRecentKeys();
        return migrated;
      }
    } catch (e) {
      return normalizeRecentList(readLegacyRecents());
    }

    try {
      const list = normalizeRecentList(readRecentsFile(filePath));
      removeLegacyRecentKeys();
      return list;
    } catch (e) {
      return [];
    }
  }

  function saveRecentFiles(list) {
    const payload = normalizeRecentList(list);
    const filePath = recentsFilePath();
    if (!filePath) {
      storageSet(deviceStorageKey(RECENTS_KEY), payload, { allowLocalStorage: false });
      return payload;
    }
    try {
      const existed = fs.existsSync(filePath);
      writeJsonFileSafe(filePath, payload);
      if (!existed) removeLegacyRecentKeys();
    } catch (e) {
      // 本地目录写入失败时保留旧记录，避免本机路径重新进入同步库
    }
    return payload;
  }

  function addRecentFile(filePath, fileName) {
    const checked = normalizeLocalJsonPath(filePath);
    if (!checked.ok) return getRecentFiles();
    const entry = {
      type: 'file',
      path: checked.path,
      name: (typeof fileName === 'string' && fileName.trim()) || path.basename(checked.path),
      openedAt: Date.now()
    };
    const next = [
      entry,
      ...getRecentFiles().filter((item) => recentIdentity(item) !== recentIdentity(entry))
    ].slice(0, MAX_RECENTS);
    return saveRecentFiles(next);
  }

  function addRecentUrl(url, fileName) {
    const checked = validateHttpUrl(url);
    if (!checked.ok) return getRecentFiles();
    const entry = {
      type: 'url',
      url: checked.url,
      name:
        (typeof fileName === 'string' && fileName.trim()) ||
        checked.parsed.pathname.split('/').pop() ||
        'animation.json',
      openedAt: Date.now()
    };
    const next = [
      entry,
      ...getRecentFiles().filter((item) => recentIdentity(item) !== recentIdentity(entry))
    ].slice(0, MAX_RECENTS);
    return saveRecentFiles(next);
  }

  function removeRecentItem(target) {
    let identity = '';
    if (typeof target === 'string') {
      identity = /^https?:\/\//i.test(target) ? `url:${target}` : `file:${target}`;
    } else if (target && typeof target === 'object') {
      const normalized = normalizeRecentItem(target);
      identity = normalized ? recentIdentity(normalized) : '';
    }
    if (!identity) return getRecentFiles();
    return saveRecentFiles(getRecentFiles().filter((item) => recentIdentity(item) !== identity));
  }

  function clearRecentFiles() {
    return saveRecentFiles([]);
  }

  function clearMissingRecentFiles() {
    const before = getRecentFiles();
    const next = before.filter((item) => item.type === 'url' || fileExistsAsRegularFile(item.path));
    saveRecentFiles(next);
    return {
      list: next,
      removed: before.length - next.length
    };
  }

  return {
    loadSettings,
    saveSettings,
    getRecentFiles,
    addRecentFile,
    addRecentUrl,
    removeRecentItem,
    clearRecentFiles,
    clearMissingRecentFiles
  };
}

function openFileDialog() {
  if (typeof utools === 'undefined' || typeof utools.showOpenDialog !== 'function') {
    return null;
  }
  const files = utools.showOpenDialog({
    filters: [{ name: 'Lottie JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  return Array.isArray(files) && files.length > 0 ? files[0] : null;
}

function copyText(text) {
  const value = String(text || '');
  if (!value) return false;
  if (typeof utools !== 'undefined' && typeof utools.copyText === 'function') {
    utools.copyText(value);
    return true;
  }
  return false;
}

function showInFolder(filePath) {
  if (!filePath || !fileExistsAsRegularFile(filePath)) return false;
  if (typeof utools !== 'undefined' && typeof utools.shellShowItemInFolder === 'function') {
    utools.shellShowItemInFolder(filePath);
    return true;
  }
  return false;
}

function isDarkColors() {
  if (typeof utools !== 'undefined' && typeof utools.isDarkColors === 'function') {
    return !!utools.isDarkColors();
  }
  return null;
}

function isMacOS() {
  if (typeof utools !== 'undefined' && typeof utools.isMacOS === 'function') {
    return !!utools.isMacOS();
  }
  return process.platform === 'darwin';
}

function resolveDroppedFilePath(file) {
  if (!file || typeof file !== 'object') return null;

  try {
    if (typeof utools !== 'undefined' && typeof utools.getPathForFile === 'function') {
      const p = utools.getPathForFile(file);
      if (typeof p === 'string' && p.trim()) return p.trim();
    }
  } catch (e) {}

  try {
    const electron = require('electron');
    if (electron && electron.webUtils && typeof electron.webUtils.getPathForFile === 'function') {
      const p = electron.webUtils.getPathForFile(file);
      if (typeof p === 'string' && p.trim()) return p.trim();
    }
  } catch (e) {}

  return null;
}

const defaultStorage = createStorage();

module.exports = {
  DEFAULT_SETTINGS,
  MAX_RECENTS,
  clampSpeed,
  normalizeBackgroundColor,
  normalizeSettings,
  serializeSettings,
  normalizeRecentItem,
  normalizeRecentList,
  fileExistsAsRegularFile,
  createStorage,
  openFileDialog,
  copyText,
  showInFolder,
  isDarkColors,
  isMacOS,
  resolveDroppedFilePath,
  loadSettings: defaultStorage.loadSettings,
  saveSettings: defaultStorage.saveSettings,
  getRecentFiles: defaultStorage.getRecentFiles,
  addRecentFile: defaultStorage.addRecentFile,
  addRecentUrl: defaultStorage.addRecentUrl,
  removeRecentItem: defaultStorage.removeRecentItem,
  clearRecentFiles: defaultStorage.clearRecentFiles,
  clearMissingRecentFiles: defaultStorage.clearMissingRecentFiles
};
