const fs = require('fs');
const path = require('path');
const { execSync } = require('child_process');
const https = require('https');
const http = require('http');

// 当前加载的Lottie文件
let currentLottieData = null;
let currentFilePath = null;
let currentFileUrl = null;
let currentSettings = {
  loop: true,
  autoplay: true,
  speed: 1,
  direction: 1,
  backgroundColor: 'transparent'
};

/**
 * 加载Lottie JSON文件
 * @param {string} filePath 文件路径
 * @returns {Object} 加载结果
 */
function loadLottieFile(filePath) {
  try {
    if (!filePath) return { success: false, message: '文件路径无效' };
    
    if (!fs.existsSync(filePath)) {
      return { success: false, message: '文件不存在' };
    }
    
    const fileContent = fs.readFileSync(filePath, 'utf8');
    let jsonData;
    
    try {
      jsonData = JSON.parse(fileContent);
    } catch (error) {
      return { success: false, message: '无效的JSON文件' };
    }
    
    // 验证是否为有效的Lottie文件
    if (!jsonData.v || !jsonData.layers) {
      return { success: false, message: '不是有效的Lottie动画文件' };
    }
    
    currentLottieData = jsonData;
    currentFilePath = filePath;
    currentFileUrl = null;
    
    return {
      success: true,
      data: jsonData,
      fileName: path.basename(filePath),
      filePath: filePath
    };
  } catch (error) {
    console.error('加载Lottie文件失败:', error);
    return { success: false, message: `加载失败: ${error.message}` };
  }
}

/**
 * 从URL加载Lottie JSON
 * @param {string} url Lottie文件的URL
 * @returns {Promise<Object>} 加载结果的Promise
 */
function loadLottieFromUrl(url) {
  return new Promise((resolve, reject) => {
    if (!url) {
      resolve({ success: false, message: 'URL无效' });
      return;
    }
    
    // 确定使用http还是https
    const client = url.startsWith('https') ? https : http;
    
    client.get(url, (response) => {
      if (response.statusCode < 200 || response.statusCode >= 300) {
        resolve({ success: false, message: `获取失败，状态码: ${response.statusCode}` });
        return;
      }
      
      let data = '';
      
      response.on('data', (chunk) => {
        data += chunk;
      });
      
      response.on('end', () => {
        try {
          const jsonData = JSON.parse(data);
          
          // 验证是否为有效的Lottie文件
          if (!jsonData.v || !jsonData.layers) {
            resolve({ success: false, message: '不是有效的Lottie动画文件' });
            return;
          }
          
          currentLottieData = jsonData;
          currentFilePath = null;
          currentFileUrl = url;
          
          const fileName = url.split('/').pop() || 'animation.json';
          
          resolve({
            success: true,
            data: jsonData,
            fileName: fileName,
            fileUrl: url
          });
        } catch (error) {
          resolve({ success: false, message: `解析JSON失败: ${error.message}` });
        }
      });
    }).on('error', (error) => {
      resolve({ success: false, message: `网络请求失败: ${error.message}` });
    });
  });
}

/**
 * 预览Lottie动画
 * @param {Object} settings 预览设置
 * @returns {Object} 预览结果
 */
function previewLottie(settings = {}) {
  if (!currentLottieData) {
    return { success: false, message: '没有加载Lottie文件' };
  }
  
  // 更新设置
  if (settings) {
    currentSettings = { ...currentSettings, ...settings };
  }
  
  return {
    success: true,
    data: currentLottieData,
    settings: currentSettings
  };
}

/**
 * 获取当前Lottie动画信息
 * @returns {Object} Lottie信息
 */
function getLottieInfo() {
  if (!currentLottieData) {
    return { success: false, message: '没有加载Lottie文件' };
  }
  
  const info = {
    version: currentLottieData.v,
    frameRate: currentLottieData.fr,
    width: currentLottieData.w,
    height: currentLottieData.h,
    totalFrames: currentLottieData.op - currentLottieData.ip,
    startFrame: currentLottieData.ip,
    endFrame: currentLottieData.op,
    layers: currentLottieData.layers.length,
    assets: currentLottieData.assets ? currentLottieData.assets.length : 0,
    fileName: currentFilePath ? path.basename(currentFilePath) : 
              currentFileUrl ? currentFileUrl.split('/').pop() || 'animation.json' : null,
    filePath: currentFilePath,
    fileUrl: currentFileUrl
  };
  
  return {
    success: true,
    info
  };
}

/**
 * 更新Lottie预览设置
 * @param {Object} settings 新设置
 * @returns {Object} 更新后的设置
 */
function updateLottieSettings(settings) {
  if (settings) {
    currentSettings = { ...currentSettings, ...settings };
  }
  
  return { success: true, settings: currentSettings };
}

// 导出模块
module.exports = {
  loadLottieFile,
  loadLottieFromUrl,
  previewLottie,
  getLottieInfo,
  updateLottieSettings
}; 