const utils = require('./script/utils.js');
const lottie = require('./script/lottie.js');

window.services = {
  initDarkMode: utils.initDarkMode,
  teardownDarkMode: utils.teardownDarkMode,
  applyDarkMode: utils.applyDarkMode,
  showLoading: utils.showLoading,
  removeLoading: utils.removeLoading,
  showError: utils.showError,
  showToast: utils.showToast,
  formatLoadError: utils.formatLoadError,
  openFileDialog: utils.openFileDialog,
  loadSettings: utils.loadSettings,
  saveSettings: utils.saveSettings,
  getRecentFiles: utils.getRecentFiles,
  addRecentFile: utils.addRecentFile,
  addRecentUrl: utils.addRecentUrl,
  removeRecentFile: utils.removeRecentFile,
  removeRecentItem: utils.removeRecentItem,
  clearRecentFiles: utils.clearRecentFiles,
  clearMissingRecentFiles: utils.clearMissingRecentFiles,
  fileExists: utils.fileExists,
  recentItemExists: utils.recentItemExists,
  formatOpenedAt: utils.formatOpenedAt,
  copyText: utils.copyText,
  showInFolder: utils.showInFolder,

  loadLottieFile: lottie.loadLottieFile,
  loadLottieFromUrl: lottie.loadLottieFromUrl,
  getLottieInfo: lottie.getLottieInfo
};
