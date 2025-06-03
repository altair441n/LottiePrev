// 全局 services 变量
let services;

// 全局变量
let lottieAnimation = null;
let animationData = null;
let isPlaying = true;
let hasCompleted = false;
let currentSettings = {
  loop: true,
  autoplay: true,
  speed: 1,
  backgroundColor: '#FFFFFF'
};

// DOM 元素
const lottieContainer = document.getElementById('lottieContainer');
const fileInfoContent = document.getElementById('fileInfoContent');
const frameSlider = document.getElementById('frameSlider');
const currentFrameEl = document.getElementById('currentFrame');
const totalFramesEl = document.getElementById('totalFrames');
const openFileBtn = document.getElementById('openFileBtn');
const openUrlBtn = document.getElementById('openUrlBtn');
const urlInputModal = document.getElementById('urlInputModal');
const lottieUrlInput = document.getElementById('lottieUrlInput');
const loadUrlBtn = document.getElementById('loadUrlBtn');
const cancelUrlBtn = document.getElementById('cancelUrlBtn');
const speedRange = document.getElementById('speedRange');
const speedValue = document.getElementById('speedValue');
const loopToggle = document.getElementById('loopToggle');
const autoplayToggle = document.getElementById('autoplayToggle');
const bgColorPicker = document.getElementById('bgColorPicker');
const playPauseBtn = document.getElementById('playPauseBtn');
const stopBtn = document.getElementById('stopBtn');

// 页面加载完成后初始化
document.addEventListener('DOMContentLoaded', init);

// 初始化页面
function init() {
  // 获取 services 对象
  services = window.services;

  // 初始化深色模式
  services.initDarkMode();

  // 初始化UI控件状态与设置同步
  syncUIWithSettings();

  // 渲染速度标记
  renderSpeedMarks();

  // 设置事件监听器
  setupEventListeners();

  // 设置拖放区域
  setupDropZone();

  // 确保自定义按钮初始状态为彩虹色
  resetCustomColorButton();

  // 设置插件相关事件监听和处理从入口传入的文件
  bindEvents();
}

// 设置事件监听器
function setupEventListeners() {
  // 文件打开按钮
  openFileBtn.addEventListener('click', handleOpenFile);

  // 网络加载按钮
  openUrlBtn.addEventListener('click', showUrlInputModal);
  loadUrlBtn.addEventListener('click', handleLoadUrl);
  cancelUrlBtn.addEventListener('click', hideUrlInputModal);

  // 播放控制
  frameSlider.addEventListener('input', handleSliderChange);
  playPauseBtn.addEventListener('click', togglePlayPause);
  stopBtn.addEventListener('click', stopAnimation);

  // 动画设置
  speedRange.addEventListener('input', updateSpeed);
  loopToggle.addEventListener('change', updateLoop);
  autoplayToggle.addEventListener('change', updateAutoplay);
  bgColorPicker.addEventListener('input', updateBackgroundColorFromPicker);

  // 预设颜色事件监听
  const colorPresets = document.querySelectorAll('.color-preset:not(#customColorBtn)');
  colorPresets.forEach(preset => {
    preset.addEventListener('click', () => {
      const color = preset.getAttribute('data-color');
      setPresetBackgroundColor(color);
    });
  });

  // 自定义颜色按钮
  const customColorBtn = document.getElementById('customColorBtn');
  if (customColorBtn) {
    customColorBtn.addEventListener('click', () => {
      bgColorPicker.click();
    });
  }

  // speedRange 拖动吸附
  speedRange.addEventListener('input', function () {
    let val = parseFloat(speedRange.value);
    // 吸附到0.5的倍数
    const snapVals = [];
    for (let v = 0.5; v <= 3.0; v += 0.5) snapVals.push(v);
    for (const snap of snapVals) {
      if (Math.abs(val - snap) < 0.08) {
        val = snap;
        speedRange.value = snap.toFixed(1);
        break;
      }
    }
    speedValue.textContent = `${parseFloat(speedRange.value).toFixed(1)}x`;
  });

  // 保证 speedValue 始终一位小数
  speedRange.addEventListener('change', function () {
    speedValue.textContent = `${parseFloat(speedRange.value).toFixed(1)}x`;
  });
}

// 处理滑块改变事件
function handleSliderChange() {
  if (!lottieAnimation) return;
  
  // 获取滑块当前值作为目标帧
  const targetFrame = parseInt(frameSlider.value);
  
  // 如果动画在播放，先暂停
  const wasPlaying = isPlaying;
  if (wasPlaying) {
    lottieAnimation.pause();
  }
  
  // 设置动画到指定帧
  lottieAnimation.goToAndStop(targetFrame, true);
  
  // 更新当前帧显示
  currentFrameEl.textContent = targetFrame;
  
  // 如果之前是播放状态且用户松开滑块，则继续播放
  if (wasPlaying) {
    // 添加mouseup事件来检测用户是否松开滑块
    const resumePlayback = function() {
      lottieAnimation.play();
      isPlaying = true;
      updatePlayPauseButtonState();
      // 移除事件监听器
      frameSlider.removeEventListener('mouseup', resumePlayback);
      document.removeEventListener('mouseup', resumePlayback);
    };
    
    frameSlider.addEventListener('mouseup', resumePlayback);
    document.addEventListener('mouseup', resumePlayback);
  }
}

// 设置拖放区域
function setupDropZone() {
  lottieContainer.addEventListener('dragover', (e) => {
    e.preventDefault();
    lottieContainer.classList.add('drag-over');
  });

  lottieContainer.addEventListener('dragleave', () => {
    lottieContainer.classList.remove('drag-over');
  });

  lottieContainer.addEventListener('drop', (e) => {
    e.preventDefault();
    lottieContainer.classList.remove('drag-over');

    if (e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (file.name.endsWith('.json')) {
        loadLottieFile(file.path);
      } else {
        services.showError('请选择有效的 Lottie JSON 文件');
      }
    }
  });
}

// 处理打开文件操作
function handleOpenFile() {
  const filePath = services.openFileDialog();
  if (filePath) {
    loadLottieFile(filePath);
  }
}

// 显示URL输入对话框
function showUrlInputModal() {
  urlInputModal.classList.add('active');
  lottieUrlInput.focus();

  // 添加按Enter键加载的功能
  lottieUrlInput.addEventListener('keypress', function (e) {
    if (e.key === 'Enter') {
      handleLoadUrl();
    }
  });
}

// 隐藏URL输入对话框
function hideUrlInputModal() {
  urlInputModal.classList.remove('active');
  lottieUrlInput.value = '';
}

// 处理URL加载
function handleLoadUrl() {
  const url = lottieUrlInput.value.trim();
  if (!url) {
    services.showError('请输入有效的URL');
    return;
  }

  // 先确保停止和清理任何现有的动画
  if (lottieAnimation) {
    // 停止所有正在进行的动画操作
    lottieAnimation.stop();
    // 销毁动画实例
    lottieAnimation.destroy();
    lottieAnimation = null;
    // 重置状态
    isPlaying = false;
    hasCompleted = false;
  }

  services.showLoading('加载网络Lottie文件...');

  // 验证URL格式
  try {
    new URL(url);
  } catch (e) {
    services.showError('无效的URL格式');
    services.removeLoading();
    return;
  }

  // 调用服务加载网络Lottie
  services.loadLottieFromUrl(url)
    .then(result => {
      if (result.success) {
        animationData = result.data;

        // 显示文件信息
        displayFileInfo();

        // 延迟一点时间再创建动画，确保DOM已更新
        setTimeout(() => {
          // 确保之前的动画已经被完全清理
          if (lottieContainer) {
            lottieContainer.innerHTML = '';
          }
          
          // 创建 Lottie 动画但先不自动播放
          createLottieAnimation(false);
          
          // 确保动画从第一帧开始
          if (lottieAnimation) {
            // 先停在第一帧
            lottieAnimation.goToAndStop(0, true);
            
            // 如果设置了自动播放，则延迟一点时间再播放
            if (currentSettings.autoplay) {
              setTimeout(() => {
                if (lottieAnimation) {  // 再次检查以确保动画还存在
                  lottieAnimation.play();
                  isPlaying = true;
                  updatePlayPauseButtonState();
                }
              }, 100);
            }
          }
        }, 50);

        hideUrlInputModal();
      } else {
        services.showError(`加载失败: ${result.message}`);
      }
      services.removeLoading();
    })
    .catch(error => {
      services.showError(`加载失败: ${error.message}`);
      services.removeLoading();
    });
}

// 加载 Lottie 文件
function loadLottieFile(filePath) {
  // 先确保停止和清理任何现有的动画
  if (lottieAnimation) {
    // 停止所有正在进行的动画操作
    lottieAnimation.stop();
    // 销毁动画实例
    lottieAnimation.destroy();
    lottieAnimation = null;
    // 重置状态
    isPlaying = false;
    hasCompleted = false;
  }

  services.showLoading('加载 Lottie 文件...');

  // 调用 preload.js 中的方法加载文件
  const result = services.loadLottieFile(filePath);

  if (result.success) {
    animationData = result.data;

    // 显示文件信息
    displayFileInfo();

    // 延迟一点时间再创建动画，确保DOM已更新
    setTimeout(() => {
      // 确保之前的动画已经被完全清理
      if (lottieContainer) {
        lottieContainer.innerHTML = '';
      }
      
      // 创建 Lottie 动画但先不自动播放
      createLottieAnimation(false);
      
      // 确保动画从第一帧开始
      if (lottieAnimation) {
        // 先停在第一帧
        lottieAnimation.goToAndStop(0, true);
        
        // 如果设置了自动播放，则延迟一点时间再播放
        if (currentSettings.autoplay) {
          setTimeout(() => {
            if (lottieAnimation) {  // 再次检查以确保动画还存在
              lottieAnimation.play();
              isPlaying = true;
              updatePlayPauseButtonState();
            }
          }, 100);
        }
      }
    }, 50);
  } else {
    services.showError(`加载失败: ${result.message}`);
  }

  services.removeLoading();
}

// 显示文件信息
function displayFileInfo() {
  const info = services.getLottieInfo().info;

  // 更新总帧数（考虑帧索引从0开始的情况）
  const totalFrames = info.totalFrames;
  totalFramesEl.textContent = totalFrames;
  
  // 重置并配置进度条
  frameSlider.min = 0;
  frameSlider.max = totalFrames;
  resetFrameInfo();

  // 构建信息表格
  const table = document.createElement('table');

  const rows = [
    {label: '文件名', value: info.fileName},
    {label: '尺寸', value: `${info.width} × ${info.height}`},
    {label: '帧率', value: `${info.frameRate} fps`},
    {label: '总帧数', value: info.totalFrames},
    {label: '图层数', value: info.layers},
    {label: '素材数', value: info.assets},
    {label: 'Lottie 版本', value: info.version}
  ];

  rows.forEach(row => {
    const tr = document.createElement('tr');
    const tdLabel = document.createElement('td');
    const tdValue = document.createElement('td');

    tdLabel.textContent = row.label;
    tdValue.textContent = row.value;

    tr.appendChild(tdLabel);
    tr.appendChild(tdValue);
    table.appendChild(tr);
  });

  fileInfoContent.innerHTML = '';
  fileInfoContent.appendChild(table);
}

// 创建 Lottie 动画
function createLottieAnimation(shouldAutoplay = null) {
  try {
    // 清理现有动画
    if (lottieAnimation) {
      try {
        lottieAnimation.stop();
        lottieAnimation.destroy();
      } catch (e) {
        console.error('清理旧动画时出错:', e);
      }
      lottieAnimation = null;
    }

    // 清理容器
    if (lottieContainer) {
      lottieContainer.innerHTML = '';
    }
    
    // 初始化帧信息显示
    resetFrameInfo();

    // 决定是否自动播放
    const autoplay = shouldAutoplay !== null ? shouldAutoplay : currentSettings.autoplay;

    // 检查动画数据是否有效
    if (!animationData) {
      console.error('动画数据无效，无法创建动画');
      return;
    }

    // 应用当前设置
    const animSettings = {
      container: lottieContainer,
      renderer: 'svg',
      loop: currentSettings.loop,
      autoplay: false, // 始终设为false，手动控制播放
      animationData: animationData,
      rendererSettings: {
        preserveAspectRatio: 'xMidYMid meet',
        clearCanvas: false,
        progressiveLoad: true,
        hideOnTransparent: true,
      }
    };

    // 创建新动画
    lottieAnimation = lottie.loadAnimation(animSettings);

    // 设置速度和方向
    lottieAnimation.setSpeed(currentSettings.speed);

    // 设置背景色
    updateContainerBackground();

    // 添加帧更新事件
    lottieAnimation.addEventListener('enterFrame', updateFrameInfo);

    // 添加帧数计算偏移修正函数
    lottieAnimation.addEventListener('DOMLoaded', function() {
      try {
        // 检查动画的真实总帧数
        const totalFrames = lottieAnimation.getDuration(true);
        console.log(`真实总帧数: ${totalFrames}, 标称总帧数: ${lottieAnimation.totalFrames}`);
        
        // 更新进度条的最大值为准确的总帧数
        frameSlider.max = totalFrames;
        totalFramesEl.textContent = totalFrames;
        
        // 确保位于第一帧
        if (lottieAnimation) {
          lottieAnimation.goToAndStop(0, true);
          updateFrameInfo();
        }
      } catch (e) {
        console.error('DOMLoaded事件处理出错:', e);
      }
    });

    // 添加动画完成事件监听器
    lottieAnimation.addEventListener('complete', function() {
      try {
        // 如果未设置循环，则在完成后更新状态
        if (!currentSettings.loop) {
          isPlaying = false;
          hasCompleted = true;
          updatePlayPauseButtonState();
          
          // 获取真正的最后一帧(兼容性更强的方法)
          const lastFrame = lottieAnimation.totalFrames;
          console.log(`尝试设置到最后一帧: ${lastFrame}`);
          
          // 确保停在真正的最后一帧
          setTimeout(() => {
            if (lottieAnimation) {
              lottieAnimation.goToAndStop(lastFrame, true);
              // 更新显示
              updateFrameInfo();
            }
          }, 50);
        }
      } catch (e) {
        console.error('处理动画完成事件出错:', e);
      }
    });

    // 添加错误事件监听
    lottieAnimation.addEventListener('error', function(error) {
      console.error('Lottie动画错误:', error);
      services.showError('动画播放出错，请尝试重新加载文件');
    });

    // 重置播放完成状态
    hasCompleted = false;
    
    // 为后续播放准备状态
    isPlaying = autoplay;
    updatePlayPauseButtonState();
    
    return true;
  } catch (error) {
    console.error('创建动画时出错:', error);
    services.showError('创建动画失败，请尝试重新加载文件');
    return false;
  }
}

// 添加帧信息重置函数
function resetFrameInfo() {
  frameSlider.value = 0;
  currentFrameEl.textContent = "0";
}

// 更新帧信息
function updateFrameInfo() {
  if (!lottieAnimation) return;

  const currentFrame = Math.round(lottieAnimation.currentFrame);
  currentFrameEl.textContent = currentFrame;
  frameSlider.value = currentFrame;
}

// 切换播放/暂停状态
function togglePlayPause() {
  if (!lottieAnimation) return;

  try {
    if (isPlaying) {
      lottieAnimation.pause();
      isPlaying = false;
    } else {
      // 检查是否应该从头开始播放
      const shouldRestart = 
        // 如果接近动画结束
        (lottieAnimation.currentFrame >= lottieAnimation.totalFrames - 5) || 
        // 或者动画已停止在结束位置或接近结束位置
        (lottieAnimation.currentFrame >= lottieAnimation.totalFrames - 2) ||
        // 或者动画已经播放完成过一次
        hasCompleted;
      
      if (shouldRestart) {
        // 从第一帧开始
        lottieAnimation.goToAndPlay(0, true);
        hasCompleted = false;
      } else {
        // 从当前位置继续
        lottieAnimation.play();
      }
      isPlaying = true;
    }

    updatePlayPauseButtonState();
  } catch (error) {
    console.error('切换播放状态时出错:', error);
    // 尝试重置动画状态
    isPlaying = false;
    updatePlayPauseButtonState();
  }
}

// 更新播放/暂停按钮状态
function updatePlayPauseButtonState() {
  playPauseBtn.textContent = isPlaying ? '暂停' : '播放';
}

// 停止动画
function stopAnimation() {
  if (!lottieAnimation) return;

  lottieAnimation.stop();
  // 确保回到第一帧
  lottieAnimation.goToAndStop(0, true);
  isPlaying = false;
  updatePlayPauseButtonState();
}

// 更新速度
function updateSpeed() {
  if (!lottieAnimation) return;

  const speed = parseFloat(speedRange.value);
  speedValue.textContent = `${speed.toFixed(1)}x`;
  lottieAnimation.setSpeed(speed);
  currentSettings.speed = speed;
}

// 更新循环设置
function updateLoop() {
  // 始终更新当前设置
  const loop = loopToggle.checked;
  currentSettings.loop = loop;
  
  // 如果有活动的动画，也更新动画属性
  if (lottieAnimation) {
    lottieAnimation.setLoop(loop);
    
    // 如果已经播放结束，则需要重新启动
    if (!isPlaying && loop && lottieAnimation.currentFrame >= lottieAnimation.totalFrames - 1) {
      lottieAnimation.goToAndPlay(0, true);
      isPlaying = true;
      updatePlayPauseButtonState();
    }
  }
}

// 更新自动播放设置
function updateAutoplay() {
  currentSettings.autoplay = autoplayToggle.checked;
  // 自动播放只会在下次加载时生效
}

// 从颜色选择器更新背景颜色并更新自定义按钮的外观
function updateBackgroundColorFromPicker() {
  const newColor = bgColorPicker.value;
  currentSettings.backgroundColor = newColor;
  updateContainerBackground();
  updateCustomColorButton(newColor);
}

// 设置预设背景颜色
function setPresetBackgroundColor(color) {
  currentSettings.backgroundColor = color;
  // 同步颜色选择器的值
  bgColorPicker.value = color;
  updateContainerBackground();
  // 重置自定义颜色按钮为彩虹色
  resetCustomColorButton();
}

// 更新自定义颜色按钮的外观
function updateCustomColorButton(color) {
  const customBtn = document.getElementById('customColorBtn');
  if (customBtn) {
    // 移除彩虹渐变样式
    customBtn.classList.remove('custom-color');
    // 设置为选中的颜色
    customBtn.style.backgroundColor = color;
  }
}

// 更新容器背景
function updateContainerBackground() {
  lottieContainer.style.backgroundColor = currentSettings.backgroundColor;
}

// 重置自定义颜色按钮为默认的彩虹色
function resetCustomColorButton() {
  const customBtn = document.getElementById('customColorBtn');
  if (customBtn) {
    customBtn.style.backgroundColor = '';
    customBtn.classList.add('custom-color');
  }
}

// 生成速度锚点圆点
function renderSpeedMarks() {
  // 设置初始速度值显示
  if (speedValue && speedRange) {
    speedValue.textContent = `${parseFloat(speedRange.value).toFixed(1)}x`;
  }

  const marks = [];
  for (let v = 0.5; v <= 3.0; v += 0.5) {
    marks.push(v.toFixed(1));
  }
  const marksContainer = document.getElementById('speedMarks');
  if (!marksContainer) return;
  marksContainer.innerHTML = '';
  const min = parseFloat(speedRange.min);
  const max = parseFloat(speedRange.max);
  marks.forEach((val) => {
    const percent = (parseFloat(val) - min) / (max - min);
    const mark = document.createElement('div');
    mark.className = 'mark';
    mark.style.left = `${percent * 100}%`;
    mark.title = val;
    marksContainer.appendChild(mark);
  });
}

function bindEvents() {
  // 监听插件进入事件
  utools.onPluginEnter(({code, type, payload}) => {
    if (code === 'lottie_preview_file' && type === 'files') {
      if (payload && payload.length > 0 && payload[0].isFile && payload[0].path.endsWith('.json')) {
        loadLottieFile(payload[0].path);
      } else {
        services.showError('请选择有效的 Lottie JSON 文件');
      }
    } else if (code === 'lottie_preview_link' && type === 'regex') {
      if (payload && typeof payload === 'string' && payload.match(/^https?:\/\/.+\.json$/i)) {
        // 对于网络链接，直接填充URL输入框并加载
        lottieUrlInput.value = payload;
        handleLoadUrl();
      } else {
        services.showError('请提供有效的 Lottie JSON 链接');
      }
    }
  });
}

// 新增同步UI和设置的函数
function syncUIWithSettings() {
  // 同步循环设置
  loopToggle.checked = currentSettings.loop;
  
  // 同步自动播放设置
  autoplayToggle.checked = currentSettings.autoplay;
  
  // 同步速度设置
  speedRange.value = currentSettings.speed;
  speedValue.textContent = `${currentSettings.speed.toFixed(1)}x`;
  
  // 同步背景色设置
  bgColorPicker.value = currentSettings.backgroundColor;
  
  // 如果是默认颜色或自定义色
  if (currentSettings.backgroundColor === bgColorPicker.value) {
    updateCustomColorButton(currentSettings.backgroundColor);
  } else {
    resetCustomColorButton();
  }
}