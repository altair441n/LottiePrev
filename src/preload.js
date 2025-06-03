// 导入相关模块
const fs = require('fs');
const path = require('path');

// 获取工具集合
const utils = require('./script/utils.js');
const lottie = require('./script/lottie.js');

// 在 uTools 环境中，直接将 API 附加到 window 对象
window.services = {
  // 工具函数
  initDarkMode: utils.initDarkMode,
  showLoading: utils.showLoading,
  removeLoading: utils.removeLoading,
  showError: utils.showError,
  showToast: utils.showToast,
  openFileDialog: utils.openFileDialog,

  // Lottie 相关函数
  loadLottieFile: lottie.loadLottieFile,
  loadLottieFromUrl: lottie.loadLottieFromUrl,
  previewLottie: lottie.previewLottie,
  getLottieInfo: lottie.getLottieInfo,
  updateLottieSettings: lottie.updateLottieSettings,
};