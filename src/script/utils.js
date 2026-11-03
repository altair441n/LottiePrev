const fs = require('fs');
const path = require('path');

const SETTINGS_KEY = 'lottieprev.settings';
const RECENTS_KEY = 'lottieprev.recents';
const SETTINGS_FILE_NAME = 'settings.json';
const RECENTS_FILE_NAME = 'recents.json';
const MAX_RECENTS = 8;

const DEFAULT_SETTINGS = {
  loop: true,
  autoplay: true,
  speed: 1,
  backgroundColor: 'transparent'
};

function isDarkMode() {
  if (typeof utools !== 'undefined' && typeof utools.isDarkColors === 'function') {
    return utools.isDarkColors();
  }
  return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
}

function applyDarkMode() {
  document.body.classList.toggle('dark-mode', isDarkMode());
}

let darkModeMediaQuery = null;

function initDarkMode() {
  teardownDarkMode();
  applyDarkMode();
  if (!window.matchMedia) return;
  darkModeMediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
  darkModeMediaQuery.addEventListener('change', applyDarkMode);
}

function teardownDarkMode() {
  if (darkModeMediaQuery) {
    darkModeMediaQuery.removeEventListener('change', applyDarkMode);
    darkModeMediaQuery = null;
  }
}

function showLoading(message = '加载中...') {
  let loadingEl = document.getElementById('loading');
  if (!loadingEl) {
    loadingEl = document.createElement('div');
    loadingEl.id = 'loading';
    loadingEl.classList.add('loading-overlay');
    const spinner = document.createElement('div');
    spinner.className = 'loading-spinner';
    const messageEl = document.createElement('div');
    messageEl.className = 'loading-message';
    loadingEl.appendChild(spinner);
    loadingEl.appendChild(messageEl);
    document.body.appendChild(loadingEl);
  }
  const messageEl = loadingEl.querySelector('.loading-message');
  if (messageEl) messageEl.textContent = message;
  loadingEl.style.display = 'flex';
}

function removeLoading() {
  const loadingEl = document.getElementById('loading');
  if (loadingEl) loadingEl.style.display = 'none';
}

function compactText(text) {
  return String(text || '').replace(/\s+/g, ' ').trim();
}

function formatLoadError(text, fallback) {
  const raw = compactText(text);
  if (/ENOTFOUND|getaddrinfo|ERR_NAME_NOT_RESOLVED/i.test(raw)) {
    return '无法解析域名，请检查网络或 URL';
  }
  if (/ECONNREFUSED/i.test(raw)) return '连接被拒绝，目标服务可能未开启';
  if (/ETIMEDOUT|ESOCKETTIMEDOUT|timeout/i.test(raw)) return '连接超时，请稍后重试';
  if (/ENETUNREACH|EHOSTUNREACH|network is unreachable/i.test(raw)) {
    return '网络不可达，请检查网络连接';
  }
  if (/certificate|CERT_|SSL|TLS|UNABLE_TO_VERIFY/i.test(raw)) {
    return 'HTTPS 证书校验失败';
  }
  if (/Unexpected token|is not valid JSON|JSON\.parse/i.test(raw)) {
    return '返回内容不是有效 JSON';
  }
  if (/状态码:\s*404|status code:?\s*404|\b404\b/i.test(raw)) return '资源不存在（404）';
  if (/状态码:\s*403|status code:?\s*403|\b403\b/i.test(raw)) return '无权限访问（403）';
  if (/重定向过多|too many redirects/i.test(raw)) return '重定向过多，请检查链接';
  return raw || fallback || '加载失败';
}

function showError(message, duration = 3000) {
  const full = formatLoadError(message);
  const display = full.length > 80 ? `${full.slice(0, 80)}…` : full;

  const errorDiv = document.createElement('div');
  errorDiv.classList.add('error-toast');
  errorDiv.textContent = display;
  if (full.length > 80) errorDiv.title = full;

  document.body.appendChild(errorDiv);

  setTimeout(() => errorDiv.classList.add('show'), 10);

  setTimeout(() => {
    errorDiv.classList.remove('show');
    setTimeout(() => errorDiv.remove(), 300);
  }, duration);
}

function showToast(message, duration = 2000) {
  const toastDiv = document.createElement('div');
  toastDiv.classList.add('toast');
  toastDiv.textContent = compactText(message);
  document.body.appendChild(toastDiv);

  setTimeout(() => toastDiv.classList.add('show'), 10);

  setTimeout(() => {
    toastDiv.classList.remove('show');
    setTimeout(() => toastDiv.remove(), 300);
  }, duration);
}

function openFileDialog() {
  const files = utools.showOpenDialog({
    filters: [{ name: 'Lottie JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  return files ? files[0] : null;
}

function storageGet(key, fallback) {
  try {
    if (typeof utools !== 'undefined' && utools.dbStorage) {
      const value = utools.dbStorage.getItem(key);
      return value == null ? fallback : value;
    }
  } catch (e) {
    // ignore
  }
  try {
    const raw = localStorage.getItem(key);
    return raw == null ? fallback : JSON.parse(raw);
  } catch (e) {
    return fallback;
  }
}

function storageSet(key, value) {
  try {
    if (typeof utools !== 'undefined' && utools.dbStorage) {
      utools.dbStorage.setItem(key, value);
      return true;
    }
  } catch (e) {
    // ignore
  }
  try {
    localStorage.setItem(key, JSON.stringify(value));
    return true;
  } catch (e) {
    return false;
  }
}

// 设置和最近打开都只留在本机。
// 8.0+ 写到 getPluginLocalDataPath() 下的 settings.json、recents.json。
// 没有该接口时用 dbStorage，key 带 nativeId 前缀，不跨设备同步。
function deviceStorageKey(suffix) {
  try {
    if (typeof utools !== 'undefined' && typeof utools.getNativeId === 'function') {
      return `${utools.getNativeId()}/${suffix}`;
    }
  } catch (e) {
    // ignore
  }
  return `local/${suffix}`;
}

function pluginDataFile(fileName) {
  try {
    if (typeof utools === 'undefined' || typeof utools.getPluginLocalDataPath !== 'function') {
      return '';
    }
    const dir = utools.getPluginLocalDataPath();
    if (!dir || typeof dir !== 'string') return '';
    return path.join(dir, fileName);
  } catch (e) {
    return '';
  }
}

function recentsFilePath() {
  return pluginDataFile(RECENTS_FILE_NAME);
}

function settingsFilePath() {
  return pluginDataFile(SETTINGS_FILE_NAME);
}

function removeDbStorageItem(key) {
  try {
    if (typeof utools === 'undefined' || !utools.dbStorage || typeof utools.dbStorage.removeItem !== 'function') {
      return;
    }
    utools.dbStorage.removeItem(key);
  } catch (e) {
    // ignore
  }
}

function removeLegacyRecentKeys() {
  removeDbStorageItem(deviceStorageKey(RECENTS_KEY));
  removeDbStorageItem(RECENTS_KEY);
}

function readLegacyRecents() {
  const deviceKey = deviceStorageKey(RECENTS_KEY);
  let list = storageGet(deviceKey, null);
  if (list == null) {
    const legacy = storageGet(RECENTS_KEY, null);
    list = Array.isArray(legacy) ? legacy : [];
  }
  return Array.isArray(list) ? list : [];
}

function readRecentsFile(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!Array.isArray(parsed)) throw new Error('invalid recents');
  return parsed;
}

function normalizeRecentList(list) {
  if (!Array.isArray(list)) return [];
  return list.map(normalizeRecentItem).filter(Boolean);
}

function getRecentFilesFromDb() {
  const key = deviceStorageKey(RECENTS_KEY);
  let list = storageGet(key, null);
  // 旧全局 key 迁到带 nativeId 的本机 key
  if (list == null) {
    const legacy = storageGet(RECENTS_KEY, []);
    list = Array.isArray(legacy) ? legacy : [];
    if (list.length) storageSet(key, list);
  }
  return normalizeRecentList(list);
}

function normalizeSettings(saved) {
  if (!saved || typeof saved !== 'object' || Array.isArray(saved)) return { ...DEFAULT_SETTINGS };
  return {
    loop: saved.loop !== false,
    autoplay: saved.autoplay !== false,
    speed: typeof saved.speed === 'number' && saved.speed > 0 ? saved.speed : 1,
    backgroundColor: typeof saved.backgroundColor === 'string' ? saved.backgroundColor : 'transparent'
  };
}

function serializeSettings(settings) {
  const source = settings || {};
  return {
    loop: !!source.loop,
    autoplay: !!source.autoplay,
    speed: Number(source.speed) || 1,
    backgroundColor: source.backgroundColor || 'transparent'
  };
}

function removeStorageCopy(key) {
  removeDbStorageItem(key);
  try {
    if (typeof localStorage !== 'undefined' && localStorage) localStorage.removeItem(key);
  } catch (e) {
    // ignore
  }
}

function removeSyncedSettingsKey() {
  removeStorageCopy(SETTINGS_KEY);
}

function removeStoredSettingsKeys() {
  const deviceKey = deviceStorageKey(SETTINGS_KEY);
  if (deviceKey !== SETTINGS_KEY) removeStorageCopy(deviceKey);
  removeSyncedSettingsKey();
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
      if (storageSet(key, serializeSettings(normalized))) removeSyncedSettingsKey();
      return normalized;
    }
  }
  if (saved != null && key !== SETTINGS_KEY) removeSyncedSettingsKey();
  return normalizeSettings(saved);
}

function loadSettings() {
  const filePath = settingsFilePath();
  if (!filePath) return loadSettingsFromDb();

  try {
    if (!fs.existsSync(filePath)) {
      const migrated = readLegacySettings();
      fs.writeFileSync(filePath, JSON.stringify(serializeSettings(migrated)), 'utf8');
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
    return readLegacySettings();
  }
}

function readSettingsFile(filePath) {
  const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
    throw new Error('invalid settings');
  }
  return normalizeSettings(parsed);
}

function saveSettings(settings) {
  const payload = serializeSettings(settings);
  const filePath = settingsFilePath();
  if (!filePath) {
    const key = deviceStorageKey(SETTINGS_KEY);
    if (storageSet(key, payload) && key !== SETTINGS_KEY) removeSyncedSettingsKey();
    return;
  }
  try {
    const existed = fs.existsSync(filePath);
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
    if (!existed) removeStoredSettingsKeys();
  } catch (e) {
    // 本地目录写入失败时保留 dbStorage 旧记录，避免设置重新进入同步库
  }
}

function getRecentFiles() {
  const filePath = recentsFilePath();
  if (!filePath) return getRecentFilesFromDb();

  try {
    if (!fs.existsSync(filePath)) {
      const migrated = readLegacyRecents();
      fs.writeFileSync(filePath, JSON.stringify(migrated), 'utf8');
      removeLegacyRecentKeys();
      return normalizeRecentList(migrated);
    }
  } catch (e) {
    return normalizeRecentList(readLegacyRecents());
  }

  try {
    const list = normalizeRecentList(readRecentsFile(filePath));
    removeLegacyRecentKeys();
    return list;
  } catch (e) {
    return normalizeRecentList(readLegacyRecents());
  }
}

function normalizeRecentItem(item) {
  if (!item || typeof item !== 'object') return null;
  if (item.type === 'url' || (item.url && !item.path)) {
    if (!item.url) return null;
    return {
      type: 'url',
      url: item.url,
      name: item.name || String(item.url).split('/').pop().split('?')[0] || 'animation.json',
      openedAt: item.openedAt || null
    };
  }
  if (!item.path) return null;
  return {
    type: 'file',
    path: item.path,
    name: item.name || String(item.path).split(/[\\/]/).pop(),
    openedAt: item.openedAt || null
  };
}

function recentIdentity(item) {
  if (!item) return '';
  if (item.type === 'url') return `url:${item.url}`;
  return `file:${item.path}`;
}

function saveRecentFiles(list) {
  const payload = Array.isArray(list) ? list : [];
  const filePath = recentsFilePath();
  if (!filePath) {
    storageSet(deviceStorageKey(RECENTS_KEY), payload);
    return payload;
  }
  try {
    const existed = fs.existsSync(filePath);
    fs.writeFileSync(filePath, JSON.stringify(payload), 'utf8');
    if (!existed) removeLegacyRecentKeys();
  } catch (e) {
    // 本地目录写入失败时保留 dbStorage 旧记录，避免本机路径重新进入同步库
  }
  return payload;
}

function fileExists(filePath) {
  try {
    return !!(filePath && fs.existsSync(filePath));
  } catch (e) {
    return false;
  }
}

function recentItemExists(item) {
  if (!item) return false;
  if (item.type === 'url') return true;
  return fileExists(item.path);
}

function formatOpenedAt(ts) {
  const time = Number(ts);
  if (!time || !isFinite(time)) return '';
  const d = new Date(time);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function addRecentFile(filePath, fileName) {
  if (!filePath) return getRecentFiles();
  const entry = {
    type: 'file',
    path: filePath,
    name: fileName || filePath.split(/[\\/]/).pop(),
    openedAt: Date.now()
  };
  const next = [
    entry,
    ...getRecentFiles().filter((item) => recentIdentity(item) !== recentIdentity(entry))
  ].slice(0, MAX_RECENTS);
  return saveRecentFiles(next);
}

function addRecentUrl(url, fileName) {
  if (!url) return getRecentFiles();
  const entry = {
    type: 'url',
    url,
    name: fileName || String(url).split('/').pop().split('?')[0] || 'animation.json',
    openedAt: Date.now()
  };
  const next = [
    entry,
    ...getRecentFiles().filter((item) => recentIdentity(item) !== recentIdentity(entry))
  ].slice(0, MAX_RECENTS);
  return saveRecentFiles(next);
}

function removeRecentItem(target) {
  const identity =
    typeof target === 'string'
      ? target.startsWith('http')
        ? `url:${target}`
        : `file:${target}`
      : recentIdentity(normalizeRecentItem(target));
  return saveRecentFiles(getRecentFiles().filter((item) => recentIdentity(item) !== identity));
}

function removeRecentFile(filePath) {
  return removeRecentItem({ type: 'file', path: filePath });
}

function clearRecentFiles() {
  return saveRecentFiles([]);
}

function clearMissingRecentFiles() {
  const before = getRecentFiles();
  const next = before.filter((item) => item.type === 'url' || fileExists(item.path));
  saveRecentFiles(next);
  return {
    list: next,
    removed: before.length - next.length
  };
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
  if (!filePath) return false;
  if (typeof utools !== 'undefined' && typeof utools.shellShowItemInFolder === 'function') {
    utools.shellShowItemInFolder(filePath);
    return true;
  }
  return false;
}

module.exports = {
  initDarkMode,
  teardownDarkMode,
  applyDarkMode,
  showLoading,
  removeLoading,
  showError,
  showToast,
  formatLoadError,
  openFileDialog,
  loadSettings,
  saveSettings,
  getRecentFiles,
  addRecentFile,
  addRecentUrl,
  removeRecentFile,
  removeRecentItem,
  clearRecentFiles,
  clearMissingRecentFiles,
  fileExists,
  recentItemExists,
  formatOpenedAt,
  copyText,
  showInFolder,
  DEFAULT_SETTINGS
};
