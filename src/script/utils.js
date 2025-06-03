const process = require('process');
const {execSync} = require('child_process');
const os = require('os');

/**
 * 初始化深色模式
 * @returns {boolean} 是否为深色模式
 */
function initDarkMode() {
  const isDarkMode = window.matchMedia('(prefers-color-scheme: dark)').matches;
  document.body.classList.toggle('dark-mode', isDarkMode);
  return isDarkMode;
}

/**
 * 显示加载中状态
 * @param {string} message 加载提示信息
 */
function showLoading(message = '加载中...') {
  const loadingEl = document.getElementById('loading');
  if (loadingEl) {
    const messageEl = loadingEl.querySelector('.loading-message');
    if (messageEl) {
      messageEl.textContent = message;
    }
    loadingEl.style.display = 'flex';
  } else {
    // 创建加载元素
    const loadingDiv = document.createElement('div');
    loadingDiv.id = 'loading';
    loadingDiv.classList.add('loading-overlay');
    loadingDiv.innerHTML = `
      <div class="loading-spinner"></div>
      <div class="loading-message">${message}</div>
    `;
    document.body.appendChild(loadingDiv);
  }
}

/**
 * 移除加载状态
 */
function removeLoading() {
  const loadingEl = document.getElementById('loading');
  if (loadingEl) {
    loadingEl.style.display = 'none';
  }
}

/**
 * 显示错误提示
 * @param {string} message 错误信息
 * @param {number} duration 显示时长(ms)
 */
function showError(message, duration = 3000) {
  // 创建错误提示元素
  const errorDiv = document.createElement('div');
  errorDiv.classList.add('error-toast');
  errorDiv.textContent = message;

  document.body.appendChild(errorDiv);

  // 显示动画
  setTimeout(() => {
    errorDiv.classList.add('show');
  }, 10);

  // 自动关闭
  setTimeout(() => {
    errorDiv.classList.remove('show');
    setTimeout(() => {
      errorDiv.remove();
    }, 300);
  }, duration);
}

/**
 * 显示通用提示
 * @param {string} message 提示信息
 * @param {number} duration 显示时长(ms)
 */
function showToast(message, duration = 2000) {
  // 创建提示元素
  const toastDiv = document.createElement('div');
  toastDiv.classList.add('toast');
  toastDiv.textContent = message;

  document.body.appendChild(toastDiv);

  // 显示动画
  setTimeout(() => {
    toastDiv.classList.add('show');
  }, 10);

  // 自动关闭
  setTimeout(() => {
    toastDiv.classList.remove('show');
    setTimeout(() => {
      toastDiv.remove();
    }, 300);
  }, duration);
}

/**
 * 获取当前平台
 * @returns {string} 平台名称 (darwin, win32, linux)
 */
function getPlatform() {
  return os.platform();
}

// 获取临时目录
function getTempDir() {
  try {
    // 优先使用 uTools 的临时目录
    return utools.getPath('temp');
  } catch (error) {
    // 如果不可用，则回退到系统临时目录
    return os.tmpdir();
  }
}

/**
 * 打开文件选择对话框，选择Lottie JSON文件
 * @returns {string|null} 选择的文件路径，如果取消则返回null
 */
function openFileDialog() {
  const files = utools.showOpenDialog({
    filters: [{ name: 'Lottie JSON', extensions: ['json'] }],
    properties: ['openFile']
  });
  return files ? files[0] : null;
}

// 导出所有函数
module.exports = {
  initDarkMode,
  showLoading,
  removeLoading,
  showError,
  showToast,
  openFileDialog
};