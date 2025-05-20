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

  // Lottie 相关函数
  loadLottieFile: lottie.loadLottieFile,
  loadLottieFromUrl: lottie.loadLottieFromUrl,
  previewLottie: lottie.previewLottie,
  saveLottieAsSvg: lottie.saveLottieAsSvg,
  saveLottieAsGif: lottie.saveLottieAsGif,
  saveLottieAsMp4: lottie.saveLottieAsMp4,
  getLottieInfo: lottie.getLottieInfo,
  updateLottieSettings: lottie.updateLottieSettings,
  
  // 文件操作相关
  readFile: (filePath) => {
    try {
      return fs.readFileSync(filePath, 'utf8');
    } catch (error) {
      console.error('读取文件失败:', error);
      return null;
    }
  },
  
  saveFile: (filePath, content) => {
    try {
      fs.writeFileSync(filePath, content);
      return true;
    } catch (error) {
      console.error('保存文件失败:', error);
      return false;
    }
  },
  
  openFileDialog: () => {
    const files = utools.showOpenDialog({
      filters: [{ name: 'Lottie JSON', extensions: ['json'] }],
      properties: ['openFile']
    });
    return files ? files[0] : null;
  },
  
  showSaveDialog: (defaultPath) => {
    return utools.showSaveDialog({
      title: '保存文件',
      defaultPath: defaultPath || utools.getPath('downloads')
    });
  }
};