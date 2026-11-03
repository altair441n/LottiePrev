let services;

let lottieAnimation = null;
let animationData = null;
let isPlaying = false;
let hasCompleted = false;
let isBusy = false;
let loadSeq = 0;
let pendingPluginEnter = null;
let pluginReady = false;
let sliderWasPlaying = false;
let currentSource = { type: null, path: null, url: null, name: null };

let currentSettings = {
  loop: true,
  autoplay: true,
  speed: 1,
  backgroundColor: 'transparent'
};

const lottieContainer = document.getElementById('lottieContainer');
const lottieStage = document.getElementById('lottieStage');
const fileInfoContent = document.getElementById('fileInfoContent');
const mainContent = document.getElementById('mainContent');
const recentPage = document.getElementById('recentPage');
const recentBtn = document.getElementById('recentBtn');
const recentBackBtn = document.getElementById('recentBackBtn');
const recentListEl = document.getElementById('recentList');
const clearRecentBtn = document.getElementById('clearRecentBtn');
const clearMissingRecentBtn = document.getElementById('clearMissingRecentBtn');
const frameSlider = document.getElementById('frameSlider');
const currentFrameEl = document.getElementById('currentFrame');
const totalFramesEl = document.getElementById('totalFrames');
const currentTimeEl = document.getElementById('currentTime');
const totalTimeEl = document.getElementById('totalTime');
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
const shortcutHint = document.getElementById('shortcutHint');

function isJsonPath(nameOrPath) {
  return typeof nameOrPath === 'string' && /\.json$/i.test(nameOrPath);
}

function isMacPlatform() {
  if (typeof utools !== 'undefined' && typeof utools.isMacOS === 'function') {
    return utools.isMacOS();
  }
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
}

function updateShortcutHint() {
  if (!shortcutHint) return;
  const jumpMod = isMacPlatform() ? 'Cmd' : 'Ctrl';
  shortcutHint.setAttribute(
    'data-tip',
    [
      '空格 播放/暂停',
      '← / → 逐帧',
      `${jumpMod} + ← / → 首末帧`
    ].join('\n')
  );
}

const TIP_DELAY = 500;
let tipNode = null;
let tipTimer = 0;
let tipTarget = null;

function ensureTip() {
  if (tipNode) return tipNode;
  tipNode = document.createElement('div');
  tipNode.className = 'app-tip';
  tipNode.hidden = true;
  document.body.appendChild(tipNode);
  return tipNode;
}

function hideTip() {
  clearTimeout(tipTimer);
  tipTimer = 0;
  tipTarget = null;
  if (tipNode) tipNode.hidden = true;
}

function placeTip(host) {
  const text = host.getAttribute('data-tip') || '';
  if (!text) return;
  const node = ensureTip();
  node.textContent = text;
  node.hidden = false;
  const rect = host.getBoundingClientRect();
  const tipRect = node.getBoundingClientRect();
  const left = Math.max(8, Math.min(rect.left, window.innerWidth - tipRect.width - 8));
  let top = rect.bottom + 6;
  if (top + tipRect.height > window.innerHeight - 8) top = Math.max(8, rect.top - tipRect.height - 6);
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
}

function bindAppTips() {
  document.addEventListener('mousemove', (event) => {
    const node = event.target && event.target.closest ? event.target.closest('[data-tip]') : null;
    const host = node && node.getAttribute('data-tip') ? node : null;
    if (host === tipTarget) return;
    clearTimeout(tipTimer);
    tipTimer = 0;
    if (tipNode) tipNode.hidden = true;
    tipTarget = host;
    if (!host) return;
    tipTimer = setTimeout(() => {
      tipTimer = 0;
      if (tipTarget === host) placeTip(host);
    }, TIP_DELAY);
  });
}

function isTransparentBg(color) {
  return !color || color === 'transparent' || color === 'checkerboard';
}

// 空态提示：透明/浅色用深字；深色与彩色用白字（按亮度）
function shouldUseLightEmptyHint(color) {
  if (isTransparentBg(color)) return false;
  const raw = String(color || '').trim().replace(/^#/, '');
  let hex = raw;
  if (/^[0-9a-fA-F]{3}$/.test(hex)) {
    hex = hex.split('').map((ch) => ch + ch).join('');
  }
  if (!/^[0-9a-fA-F]{6}$/.test(hex)) return true;
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  const luma = (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  return luma < 0.65;
}

function persistSettings() {
  services.saveSettings(currentSettings);
}

function setBusy(busy) {
  isBusy = !!busy;
  openFileBtn.disabled = isBusy;
  openUrlBtn.disabled = isBusy;
  loadUrlBtn.disabled = isBusy;
  if (recentBtn) recentBtn.disabled = isBusy;
}

function setPlaybackEnabled(enabled) {
  playPauseBtn.disabled = !enabled;
  stopBtn.disabled = !enabled;
  frameSlider.disabled = !enabled;
}

function destroyCurrentAnimation() {
  if (lottieContainer) lottieContainer.classList.remove('has-animation');
  if (!lottieAnimation) return;
  try {
    lottieAnimation.stop();
    lottieAnimation.destroy();
  } catch (e) {
    console.error('清理动画失败:', e);
  }
  lottieAnimation = null;
  isPlaying = false;
  hasCompleted = false;
}

function beginLoad(message) {
  const seq = ++loadSeq;
  destroyCurrentAnimation();
  setPlaybackEnabled(false);
  setBusy(true);
  services.showLoading(message);
  return seq;
}

function finishLoad(seq) {
  if (seq !== loadSeq) return false;
  setBusy(false);
  services.removeLoading();
  return true;
}

function clearLottieStage() {
  if (lottieStage) lottieStage.innerHTML = '';
}

function scheduleAfterLoad(seq, autoplay) {
  // 容器清空后再挂载，与上一次 SVG 错开同一帧
  setTimeout(() => {
    if (seq !== loadSeq) return;
    clearLottieStage();
    createLottieAnimation(false);
    if (!lottieAnimation || seq !== loadSeq) return;

    lottieAnimation.goToAndStop(0, true);
    if (autoplay) {
      setTimeout(() => {
        if (seq !== loadSeq || !lottieAnimation) return;
        lottieAnimation.play();
        isPlaying = true;
        updatePlayPauseButtonState();
      }, 100);
    }
  }, 50);
}

function warnMissingAssets(missing) {
  if (!missing || !missing.length) return;
  const preview = missing.slice(0, 3).join('、');
  const more = missing.length > 3 ? ` 等 ${missing.length} 个` : '';
  services.showToast(`缺少外部图片: ${preview}${more}`);
}

document.addEventListener('DOMContentLoaded', init);

function init() {
  services = window.services;
  services.initDarkMode();
  currentSettings = services.loadSettings();
  syncUIWithSettings();
  setPlaybackEnabled(false);
  updateShortcutHint();
  bindAppTips();
  setupEventListeners();
  setupDropZone();
  renderRecentFiles();
  pluginReady = true;
  if (pendingPluginEnter) {
    const enter = pendingPluginEnter;
    pendingPluginEnter = null;
    handlePluginEnter(enter);
  }
}

function setupEventListeners() {
  openFileBtn.addEventListener('click', handleOpenFile);
  openUrlBtn.addEventListener('click', showUrlInputModal);
  loadUrlBtn.addEventListener('click', handleLoadUrl);
  cancelUrlBtn.addEventListener('click', hideUrlInputModal);
  urlInputModal.addEventListener('click', (e) => {
    if (e.target === urlInputModal) hideUrlInputModal();
  });

  lottieUrlInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && urlInputModal.classList.contains('active')) {
      e.preventDefault();
      handleLoadUrl();
    }
  });

  frameSlider.addEventListener('pointerdown', handleSliderPointerDown);
  frameSlider.addEventListener('input', handleSliderInput);
  frameSlider.addEventListener('pointerup', handleSliderPointerUp);
  frameSlider.addEventListener('pointercancel', handleSliderPointerUp);
  playPauseBtn.addEventListener('click', togglePlayPause);
  stopBtn.addEventListener('click', stopAnimation);

  speedRange.addEventListener('input', updateSpeed);
  speedRange.addEventListener('change', () => {
    speedValue.textContent = `${parseFloat(speedRange.value).toFixed(1)}x`;
    persistSettings();
  });
  loopToggle.addEventListener('change', updateLoop);
  autoplayToggle.addEventListener('change', updateAutoplay);
  if (bgColorPicker) {
    bgColorPicker.addEventListener('input', updateBackgroundColorFromPicker);
  }

  document.querySelectorAll('.color-preset[data-color]').forEach((preset) => {
    preset.addEventListener('click', () => {
      setPresetBackgroundColor(preset.getAttribute('data-color'));
    });
  });

  // 自定义色：透明 color input 叠在色块上，打开系统取色器

  speedRange.addEventListener('input', function () {
    let val = parseFloat(speedRange.value);
    for (let snap = 0.5; snap <= 3.0; snap += 0.5) {
      if (Math.abs(val - snap) < 0.08) {
        speedRange.value = snap.toFixed(1);
        break;
      }
    }
    speedValue.textContent = `${parseFloat(speedRange.value).toFixed(1)}x`;
  });

  if (clearRecentBtn) {
    clearRecentBtn.addEventListener('click', () => {
      services.clearRecentFiles();
      renderRecentFiles();
      services.showToast('已清空最近打开');
    });
  }

  if (clearMissingRecentBtn) {
    clearMissingRecentBtn.addEventListener('click', () => {
      const result = services.clearMissingRecentFiles();
      renderRecentFiles();
      if (result.removed > 0) {
        services.showToast(`已清除 ${result.removed} 个失效文件`);
      } else {
        services.showToast('没有失效文件');
      }
    });
  }

  if (recentBtn) {
    recentBtn.addEventListener('click', showRecentPage);
  }
  if (recentBackBtn) {
    recentBackBtn.addEventListener('click', hideRecentPage);
  }

  document.addEventListener('keydown', handleKeyboardShortcut);
}

function showRecentPage() {
  if (isBusy) return;
  hideUrlInputModal();
  renderRecentFiles();
  if (recentPage) recentPage.hidden = false;
}

function hideRecentPage() {
  if (recentPage) recentPage.hidden = true;
}

function handleKeyboardShortcut(e) {
  if (recentPage && !recentPage.hidden) {
    if (e.code === 'Escape') {
      e.preventDefault();
      hideRecentPage();
    }
    return;
  }
  if (urlInputModal.classList.contains('active')) return;
  const tag = (e.target && e.target.tagName) || '';
  // 文本输入框保留系统按键；range/checkbox 上的空格与方向键走预览快捷键
  if (tag === 'TEXTAREA' || e.target.isContentEditable) return;
  if (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;

  if (e.code === 'Space') {
    e.preventDefault();
    if (!lottieAnimation || isBusy) return;
    togglePlayPause();
    return;
  }
  if (e.code === 'ArrowLeft') {
    e.preventDefault();
    if (!lottieAnimation || isBusy) return;
    if (e.metaKey || e.ctrlKey) goToFrameEdge('start');
    else stepFrame(-1);
    return;
  }
  if (e.code === 'ArrowRight') {
    e.preventDefault();
    if (!lottieAnimation || isBusy) return;
    if (e.metaKey || e.ctrlKey) goToFrameEdge('end');
    else stepFrame(1);
  }
}

function getFrameRate() {
  if (animationData && animationData.fr) return Number(animationData.fr) || 0;
  return 0;
}

function frameToTimeLabel(frame) {
  const fr = getFrameRate();
  if (!fr) return '0.00s';
  return formatDuration(frame / fr);
}

function goToFrameEdge(edge) {
  if (!lottieAnimation) return;
  if (isPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
  const max = Math.round(Number(frameSlider.max) || lottieAnimation.totalFrames || 0);
  const target = edge === 'end' ? max : 0;
  lottieAnimation.goToAndStop(target, true);
  hasCompleted = edge === 'end';
  updateFrameInfo();
}

function stepFrame(delta) {
  if (!lottieAnimation) return;
  if (isPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
  const max = Math.round(Number(frameSlider.max) || lottieAnimation.totalFrames || 0);
  const current = Math.round(lottieAnimation.currentFrame || 0);
  const next = Math.max(0, Math.min(max, current + delta));
  lottieAnimation.goToAndStop(next, true);
  hasCompleted = next >= max;
  updateFrameInfo();
}

function handleSliderPointerDown() {
  if (!lottieAnimation) return;
  sliderWasPlaying = isPlaying;
  if (sliderWasPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
}

function handleSliderInput() {
  if (!lottieAnimation) return;
  const targetFrame = parseInt(frameSlider.value, 10);
  lottieAnimation.goToAndStop(targetFrame, true);
  currentFrameEl.textContent = String(targetFrame);
}

function handleSliderPointerUp() {
  if (!lottieAnimation) return;
  if (sliderWasPlaying) {
    lottieAnimation.play();
    isPlaying = true;
    updatePlayPauseButtonState();
  }
  sliderWasPlaying = false;
}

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
    if (isBusy) return;

    if (e.dataTransfer.files.length > 0) {
      const file = e.dataTransfer.files[0];
      if (isJsonPath(file.name)) {
        loadLottieFile(file.path);
      } else {
        services.showError('请选择有效的 Lottie JSON 文件');
      }
    }
  });
}

function handleOpenFile() {
  if (isBusy) return;
  const filePath = services.openFileDialog();
  if (filePath) loadLottieFile(filePath);
}

function showUrlInputModal() {
  if (isBusy) return;
  urlInputModal.classList.add('active');
  lottieUrlInput.focus();
}

function hideUrlInputModal() {
  urlInputModal.classList.remove('active');
  lottieUrlInput.value = '';
}

function handleLoadUrl(options = {}) {
  if (isBusy && !options.force) return;

  const url = lottieUrlInput.value.trim();
  if (!url) {
    services.showError('请输入有效的 URL');
    return;
  }

  try {
    new URL(url);
  } catch (e) {
    services.showError('无效的 URL 格式');
    return;
  }

  const seq = beginLoad('加载网络 Lottie 文件...');
  const autoplay = currentSettings.autoplay;

  services.loadLottieFromUrl(url)
    .then((result) => {
      if (seq !== loadSeq) return;
      if (result.success) {
        animationData = result.data;
        currentSource = {
          type: 'url',
          path: null,
          url: result.fileUrl || url,
          name: result.fileName || 'animation.json'
        };
        services.addRecentUrl(currentSource.url, currentSource.name);
        renderRecentFiles();
        displayFileInfo();
        warnMissingAssets(result.missingAssets);
        scheduleAfterLoad(seq, autoplay);
        hideUrlInputModal();
      } else {
        services.showError(result.message || '加载失败');
      }
    })
    .catch((error) => {
      if (seq !== loadSeq) return;
      services.showError(error.message || '加载失败');
    })
    .finally(() => {
      finishLoad(seq);
    });
}

function loadLottieFile(filePath) {
  const seq = beginLoad('加载 Lottie 文件...');
  const autoplay = currentSettings.autoplay;
  const result = services.loadLottieFile(filePath);

  if (result.success) {
    animationData = result.data;
    currentSource = {
      type: 'file',
      path: result.filePath || filePath,
      url: null,
      name: result.fileName
    };
    services.addRecentFile(currentSource.path, currentSource.name);
    renderRecentFiles();
    displayFileInfo();
    warnMissingAssets(result.missingAssets);
    scheduleAfterLoad(seq, autoplay);
  } else {
    services.showError(result.message || '加载失败');
    if (result.message === '文件不存在') {
      services.removeRecentItem({ type: 'file', path: filePath });
      renderRecentFiles();
    }
  }

  finishLoad(seq);
}

function formatDuration(seconds) {
  if (typeof seconds !== 'number' || !isFinite(seconds) || seconds < 0) return '0.00s';
  if (seconds < 10) return `${seconds.toFixed(2)}s`;
  return `${seconds.toFixed(1)}s`;
}

function reserveProgressReadouts() {
  const frameSizer = document.querySelector('.progress-frames .progress-sizer');
  const timeSizer = document.querySelector('.progress-time .progress-sizer');
  if (frameSizer && totalFramesEl) frameSizer.textContent = totalFramesEl.textContent || '0';
  if (timeSizer && totalTimeEl) timeSizer.textContent = totalTimeEl.textContent || '0.00s';
}

function displayFileInfo() {
  const infoResult = services.getLottieInfo();
  if (!infoResult.success) return;
  const info = infoResult.info;

  const totalFrames = info.totalFrames;
  totalFramesEl.textContent = totalFrames;
  frameSlider.min = 0;
  frameSlider.max = totalFrames;
  resetFrameInfo();
  if (totalTimeEl) totalTimeEl.textContent = formatDuration(info.durationSec);
  reserveProgressReadouts();

  const table = document.createElement('table');
  const rows = [
    { label: '文件名', value: info.fileName, title: info.filePath || info.fileUrl || info.fileName },
    { label: '尺寸', value: `${info.width} × ${info.height}` },
    { label: '帧率', value: `${info.frameRate} fps` },
    { label: '总帧数', value: info.totalFrames },
    { label: '时长', value: formatDuration(info.durationSec) },
    { label: '图层数', value: info.layers },
    { label: '素材数', value: info.assets },
    { label: 'Lottie 版本', value: info.version }
  ];

  if (info.missingAssets && info.missingAssets.length) {
    rows.push({
      label: '缺图',
      value: `${info.missingAssets.length} 个`,
      title: info.missingAssets.join('\n')
    });
  }

  rows.forEach((row) => {
    const tr = document.createElement('tr');
    const tdLabel = document.createElement('td');
    const tdValue = document.createElement('td');
    tdLabel.textContent = row.label;
    tdValue.textContent = row.value == null ? '' : String(row.value);
    tdValue.className = 'info-value';
    const titleText = row.title != null ? String(row.title) : tdValue.textContent;
    if (titleText) tdValue.title = titleText;
    tr.appendChild(tdLabel);
    tr.appendChild(tdValue);
    table.appendChild(tr);
  });

  fileInfoContent.innerHTML = '';
  fileInfoContent.appendChild(table);

  const actions = document.createElement('div');
  actions.className = 'file-actions';

  if (currentSource.path) {
    const revealBtn = document.createElement('button');
    revealBtn.type = 'button';
    revealBtn.className = 'btn btn-sm';
    revealBtn.textContent = '打开所在目录';
    revealBtn.addEventListener('click', () => {
      if (!services.showInFolder(currentSource.path)) {
        services.showError('当前环境不支持打开所在目录');
      }
    });
    actions.appendChild(revealBtn);

    const copyPathBtn = document.createElement('button');
    copyPathBtn.type = 'button';
    copyPathBtn.className = 'btn btn-sm';
    copyPathBtn.textContent = '复制路径';
    copyPathBtn.addEventListener('click', () => {
      if (services.copyText(currentSource.path)) {
        services.showToast('已复制路径');
      }
    });
    actions.appendChild(copyPathBtn);
  } else if (currentSource.url) {
    const copyUrlBtn = document.createElement('button');
    copyUrlBtn.type = 'button';
    copyUrlBtn.className = 'btn btn-sm';
    copyUrlBtn.textContent = '复制链接';
    copyUrlBtn.addEventListener('click', () => {
      if (services.copyText(currentSource.url)) {
        services.showToast('已复制链接');
      }
    });
    actions.appendChild(copyUrlBtn);
  }

  if (actions.childNodes.length) {
    fileInfoContent.appendChild(actions);
  }
}

function renderRecentFiles() {
  if (!recentListEl) return;
  const list = services.getRecentFiles();
  recentListEl.innerHTML = '';

  const hasItems = list.length > 0;
  const missingCount = list.filter((item) => item.type === 'file' && !services.fileExists(item.path)).length;

  if (clearRecentBtn) clearRecentBtn.disabled = !hasItems;
  if (clearMissingRecentBtn) clearMissingRecentBtn.disabled = missingCount === 0;

  if (!hasItems) {
    const empty = document.createElement('p');
    empty.className = 'recent-empty';
    empty.textContent = '暂无最近打开';
    recentListEl.appendChild(empty);
    return;
  }

  list.forEach((item) => {
    const isUrl = item.type === 'url';
    const exists = isUrl ? true : services.fileExists(item.path);
    const location = isUrl ? item.url : item.path;
    const row = document.createElement('div');
    row.className = exists ? 'recent-item' : 'recent-item recent-item-missing';

    const mainBtn = document.createElement('button');
    mainBtn.type = 'button';
    mainBtn.className = 'recent-item-main';
    mainBtn.title = location;

    const nameEl = document.createElement('span');
    nameEl.className = 'recent-item-name';
    nameEl.textContent = `${item.name || location}${isUrl ? ' · 网络' : ''}`;

    const pathEl = document.createElement('span');
    pathEl.className = 'recent-item-path';
    pathEl.textContent = location;

    mainBtn.appendChild(nameEl);
    if (!exists) {
      const metaEl = document.createElement('span');
      metaEl.className = 'recent-item-meta';
      metaEl.textContent = '文件已失效';
      mainBtn.appendChild(metaEl);
    }
    mainBtn.appendChild(pathEl);

    mainBtn.addEventListener('click', () => {
      if (isBusy) return;
      if (!exists) {
        services.showError('文件不存在，已从最近打开中移除');
        services.removeRecentItem(item);
        renderRecentFiles();
        return;
      }
      hideRecentPage();
      if (isUrl) {
        lottieUrlInput.value = item.url;
        handleLoadUrl({ force: true });
      } else {
        loadLottieFile(item.path);
      }
    });

    const side = document.createElement('div');
    side.className = 'recent-item-side';

    const removeBtn = document.createElement('button');
    removeBtn.type = 'button';
    removeBtn.className = 'recent-item-remove';
    removeBtn.textContent = '删除';
    removeBtn.title = '从最近打开中移除';
    removeBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      services.removeRecentItem(item);
      renderRecentFiles();
    });
    side.appendChild(removeBtn);

    const timeText = services.formatOpenedAt(item.openedAt);
    if (timeText) {
      const timeEl = document.createElement('span');
      timeEl.className = 'recent-item-time';
      timeEl.textContent = timeText;
      timeEl.title = timeText;
      side.appendChild(timeEl);
    }

    row.appendChild(mainBtn);
    row.appendChild(side);
    recentListEl.appendChild(row);
  });
}

function createLottieAnimation(shouldAutoplay = null) {
  try {
    destroyCurrentAnimation();
    clearLottieStage();
    resetFrameInfo();

    const autoplay = shouldAutoplay !== null ? shouldAutoplay : currentSettings.autoplay;
    if (!animationData) {
      console.error('动画数据无效');
      setPlaybackEnabled(false);
      return false;
    }

    lottieAnimation = lottie.loadAnimation({
      container: lottieStage || lottieContainer,
      renderer: 'svg',
      loop: currentSettings.loop,
      autoplay: false,
      animationData: animationData,
      rendererSettings: {
        preserveAspectRatio: 'xMidYMid meet',
        clearCanvas: false,
        progressiveLoad: true,
        hideOnTransparent: true
      }
    });

    lottieAnimation.setSpeed(currentSettings.speed);
    updateContainerBackground();
    lottieAnimation.addEventListener('enterFrame', updateFrameInfo);

    lottieAnimation.addEventListener('DOMLoaded', function () {
      try {
        if (!lottieAnimation) return;
        const totalFrames = lottieAnimation.getDuration(true);
        frameSlider.max = totalFrames;
        totalFramesEl.textContent = totalFrames;
        reserveProgressReadouts();
        lottieAnimation.goToAndStop(0, true);
        updateFrameInfo();
      } catch (e) {
        console.error('DOMLoaded 处理失败:', e);
      }
    });

    lottieAnimation.addEventListener('complete', function () {
      try {
        if (!lottieAnimation || currentSettings.loop) return;
        isPlaying = false;
        hasCompleted = true;
        updatePlayPauseButtonState();
        const lastFrame = lottieAnimation.totalFrames;
        setTimeout(() => {
          if (!lottieAnimation) return;
          lottieAnimation.goToAndStop(lastFrame, true);
          updateFrameInfo();
        }, 50);
      } catch (e) {
        console.error('complete 处理失败:', e);
      }
    });

    lottieAnimation.addEventListener('error', function (error) {
      console.error('Lottie 动画错误:', error);
      services.showError('动画播放出错，请重新加载文件');
    });

    hasCompleted = false;
    isPlaying = autoplay;
    updatePlayPauseButtonState();
    setPlaybackEnabled(true);
    if (lottieContainer) lottieContainer.classList.add('has-animation');
    return true;
  } catch (error) {
    console.error('创建动画失败:', error);
    services.showError('创建动画失败，请重新加载文件');
    setPlaybackEnabled(false);
    return false;
  }
}

function resetFrameInfo() {
  frameSlider.value = 0;
  currentFrameEl.textContent = '0';
  if (currentTimeEl) currentTimeEl.textContent = '0.00s';
  if (totalTimeEl) {
    const max = Number(frameSlider.max) || 0;
    totalTimeEl.textContent = frameToTimeLabel(max);
  }
  reserveProgressReadouts();
}

function updateFrameInfo() {
  if (!lottieAnimation) return;
  const currentFrame = Math.round(lottieAnimation.currentFrame);
  currentFrameEl.textContent = currentFrame;
  frameSlider.value = currentFrame;
  if (currentTimeEl) currentTimeEl.textContent = frameToTimeLabel(currentFrame);
  if (totalTimeEl) {
    const max = Math.round(Number(frameSlider.max) || lottieAnimation.totalFrames || 0);
    totalTimeEl.textContent = frameToTimeLabel(max);
  }
  reserveProgressReadouts();
}

function togglePlayPause() {
  if (!lottieAnimation) return;

  try {
    if (isPlaying) {
      lottieAnimation.pause();
      isPlaying = false;
    } else {
      const nearEnd =
        lottieAnimation.currentFrame >= lottieAnimation.totalFrames - 2 || hasCompleted;
      if (nearEnd) {
        lottieAnimation.goToAndPlay(0, true);
        hasCompleted = false;
      } else {
        lottieAnimation.play();
      }
      isPlaying = true;
    }
    updatePlayPauseButtonState();
  } catch (error) {
    console.error('切换播放状态失败:', error);
    isPlaying = false;
    updatePlayPauseButtonState();
  }
}

const PLAY_ICON = 'M5.5 5.5L18.5 12L5.5 18.5Z';
const PAUSE_ICON = 'M5.5 5.5H10V18.5H5.5Z M14 5.5H18.5V18.5H14Z';

function updatePlayPauseButtonState() {
  const label = isPlaying ? '暂停' : '播放';
  playPauseBtn.setAttribute('data-tip', label);
  playPauseBtn.setAttribute('aria-label', label);
  const path = playPauseBtn.querySelector('path');
  if (path) path.setAttribute('d', isPlaying ? PAUSE_ICON : PLAY_ICON);
}

function stopAnimation() {
  if (!lottieAnimation) return;
  lottieAnimation.stop();
  lottieAnimation.goToAndStop(0, true);
  isPlaying = false;
  hasCompleted = false;
  updatePlayPauseButtonState();
  updateFrameInfo();
}

function updateSpeed() {
  const speed = parseFloat(speedRange.value);
  speedValue.textContent = `${speed.toFixed(1)}x`;
  currentSettings.speed = speed;
  if (lottieAnimation) lottieAnimation.setSpeed(speed);
}

function updateLoop() {
  const loop = loopToggle.checked;
  currentSettings.loop = loop;
  persistSettings();
  if (!lottieAnimation) return;

  lottieAnimation.setLoop(loop);
  if (!isPlaying && loop && lottieAnimation.currentFrame >= lottieAnimation.totalFrames - 1) {
    lottieAnimation.goToAndPlay(0, true);
    isPlaying = true;
    updatePlayPauseButtonState();
  }
}

function updateAutoplay() {
  currentSettings.autoplay = autoplayToggle.checked;
  persistSettings();
}

function updateBackgroundColorFromPicker() {
  const newColor = bgColorPicker.value;
  currentSettings.backgroundColor = newColor;
  updateContainerBackground();
  updateCustomColorButton(newColor);
  persistSettings();
}

function setPresetBackgroundColor(color) {
  currentSettings.backgroundColor = color;
  if (!isTransparentBg(color)) {
    bgColorPicker.value = color;
  }
  updateContainerBackground();
  resetCustomColorButton();
  persistSettings();
}

function updateCustomColorButton(color) {
  const customBtn = document.getElementById('customColorBtn');
  if (!customBtn) return;
  customBtn.classList.remove('custom-color');
  customBtn.style.backgroundColor = color;
}

function updateContainerBackground() {
  if (isTransparentBg(currentSettings.backgroundColor)) {
    lottieContainer.style.backgroundColor = 'transparent';
    lottieContainer.classList.add('checkerboard');
  } else {
    lottieContainer.classList.remove('checkerboard');
    lottieContainer.style.backgroundColor = currentSettings.backgroundColor;
  }
  lottieContainer.classList.toggle(
    'empty-hint-light',
    shouldUseLightEmptyHint(currentSettings.backgroundColor)
  );
}

function resetCustomColorButton() {
  const customBtn = document.getElementById('customColorBtn');
  if (!customBtn) return;
  customBtn.style.backgroundColor = '';
  customBtn.classList.add('custom-color');
}

function syncUIWithSettings() {
  loopToggle.checked = currentSettings.loop;
  autoplayToggle.checked = currentSettings.autoplay;
  speedRange.value = currentSettings.speed;
  speedValue.textContent = `${Number(currentSettings.speed).toFixed(1)}x`;

  const bg = currentSettings.backgroundColor;
  if (isTransparentBg(bg)) {
    resetCustomColorButton();
  } else {
    bgColorPicker.value = bg;
    const presets = ['#FFFFFF', '#000000', '#808080', '#E3352F', '#3CC172', '#3490DC'];
    const isPreset = presets.some((c) => c.toLowerCase() === String(bg).toLowerCase());
    if (isPreset) resetCustomColorButton();
    else updateCustomColorButton(bg);
  }
  updateContainerBackground();
}

function handlePluginEnter({ code, type, payload }) {
  hideRecentPage();
  services.initDarkMode();
  services.applyDarkMode();

  if (code === 'lottie_preview_file' && type === 'files') {
    if (payload && payload.length > 0 && payload[0].isFile && isJsonPath(payload[0].path)) {
      loadLottieFile(payload[0].path);
    } else {
      services.showError('请选择有效的 Lottie JSON 文件');
    }
  } else if (code === 'lottie_preview_link' && type === 'regex') {
    if (payload && typeof payload === 'string' && /^https?:\/\/\S+\.json(\?\S*)?(#\S*)?$/i.test(payload)) {
      lottieUrlInput.value = payload;
      handleLoadUrl({ force: true });
    } else {
      services.showError('请提供有效的 Lottie JSON 链接');
    }
  }
}

if (typeof utools !== 'undefined') {
  utools.onPluginEnter((enter) => {
    if (!pluginReady || !window.services) {
      pendingPluginEnter = enter;
      return;
    }
    services = window.services;
    handlePluginEnter(enter);
  });

  utools.onPluginOut(() => {
    if (window.services && typeof window.services.teardownDarkMode === 'function') {
      window.services.teardownDarkMode();
    }
  });
}
