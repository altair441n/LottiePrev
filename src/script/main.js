let services;
const ui = window.LottiePrevUI;

const MAX_FALLBACK_DROP_BYTES = 20 * 1024 * 1024;
const PRESET_BG_COLORS = ['transparent', '#FFFFFF', '#000000', '#808080', '#E3352F', '#3CC172', '#3490DC'];

let darkMode = null;
let lottieAnimation = null;
let animationData = null;
let currentMissingAssets = [];
let isPlaying = false;
let pausedByPluginOut = false;
let hasCompleted = false;
let isBusy = false;
let loadSeq = 0;
let animationUserInteracted = false;
let isDraggingSlider = false;
let sliderWasPlaying = false;
let isDraggingSpeed = false;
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
const speedResetMark = document.getElementById('speedResetMark');
const loopToggle = document.getElementById('loopToggle');
const autoplayToggle = document.getElementById('autoplayToggle');
const bgColorPicker = document.getElementById('bgColorPicker');
const playPauseBtn = document.getElementById('playPauseBtn');
const stopBtn = document.getElementById('stopBtn');
const shortcutBar = document.getElementById('shortcutBar');

function isJsonPath(nameOrPath) {
  return typeof nameOrPath === 'string' && /\.json$/i.test(nameOrPath);
}

function isHttpUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    return (parsed.protocol === 'http:' || parsed.protocol === 'https:') && !!parsed.hostname;
  } catch (e) {
    return false;
  }
}

function isMacPlatform() {
  if (services && typeof services.isMacOS === 'function') {
    return services.isMacOS();
  }
  return /Mac|iPhone|iPad/i.test(navigator.platform || navigator.userAgent || '');
}

function cloneForLottie(data) {
  if (typeof structuredClone === 'function') {
    return structuredClone(data);
  }
  return JSON.parse(JSON.stringify(data));
}

function updateShortcutHint() {
  if (!shortcutBar) return;
  const mod = isMacPlatform() ? '⌘' : 'Ctrl+';
  const hints = [
    ['Space', '播放/暂停'],
    ['← / →', '逐帧'],
    [`${mod}← / →`, '首末帧'],
    ['[ / ]', '调速'],
    ['L', '循环'],
    ['B', '背景'],
    [`${mod}O`, '打开'],
    [`${mod}U`, '网络']
  ];
  const nodes = hints.map(([keyText, labelText]) => {
    const item = document.createElement('span');
    item.className = 'shortcut-item';
    const keyEl = document.createElement('span');
    keyEl.className = 'shortcut-key';
    keyEl.textContent = keyText;
    const labelEl = document.createElement('span');
    labelEl.textContent = labelText;
    item.appendChild(keyEl);
    item.appendChild(labelEl);
    return item;
  });
  shortcutBar.replaceChildren(...nodes);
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
  if (top + tipRect.height > window.innerHeight - 8) {
    top = Math.max(8, rect.top - tipRect.height - 6);
  }
  node.style.left = `${left}px`;
  node.style.top = `${top}px`;
}

function bindAppTips() {
  document.addEventListener('mousemove', (event) => {
    let host = null;
    if (event.target === speedRange && !isDraggingSpeed && isPointerOnSpeedResetMark(event.clientX)) {
      host = speedResetMark;
    } else {
      const node = event.target && event.target.closest ? event.target.closest('[data-tip]') : null;
      host = node && node.getAttribute('data-tip') ? node : null;
    }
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

  document.addEventListener('mouseleave', hideTip);
  document.addEventListener('mousedown', hideTip);
  document.addEventListener('keydown', hideTip);
  window.addEventListener('blur', hideTip);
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
  if (services) services.saveSettings(currentSettings);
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

function clearLottieStage() {
  if (lottieStage) lottieStage.replaceChildren();
}

function destroyCurrentAnimation() {
  if (lottieContainer) lottieContainer.classList.remove('has-animation');
  if (lottieAnimation) {
    try {
      lottieAnimation.stop();
      lottieAnimation.destroy();
    } catch (e) {
      console.error('清理动画失败:', e);
    }
    lottieAnimation = null;
  }
  clearLottieStage();
  isPlaying = false;
  pausedByPluginOut = false;
  hasCompleted = false;
  if (isDraggingSlider) {
    isDraggingSlider = false;
    window.removeEventListener('pointerup', handleSliderPointerUp);
    window.removeEventListener('pointercancel', handleSliderPointerUp);
  }
  sliderWasPlaying = false;
  updatePlayPauseButtonState();
}

function resetPreviewState() {
  destroyCurrentAnimation();
  animationData = null;
  currentMissingAssets = [];
  currentSource = { type: null, path: null, url: null, name: null };
  setPlaybackEnabled(false);
  frameSlider.max = 0;
  totalFramesEl.textContent = '0';
  resetFrameInfo();
  const empty = document.createElement('p');
  empty.className = 'empty-state';
  empty.textContent = '未加载文件';
  fileInfoContent.replaceChildren(empty);
}

function beginLoad(message) {
  const seq = ++loadSeq;
  setBusy(true);
  ui.showLoading(message);
  return seq;
}

function finishLoad(seq) {
  if (seq !== loadSeq) return false;
  setBusy(false);
  ui.removeLoading();
  return true;
}

function warnMissingAssets(missing) {
  if (!missing || !missing.length) return;
  const preview = missing.slice(0, 3).join('、');
  const more = missing.length > 3 ? ` 等 ${missing.length} 个` : '';
  ui.showToast(`缺少外部图片: ${preview}${more}`);
}

function applyLoadedAnimation(seq, data, source, missingAssets) {
  if (seq !== loadSeq) return false;
  animationData = data;
  currentSource = source;
  currentMissingAssets = Array.isArray(missingAssets) ? missingAssets.slice() : [];
  displayFileInfo();
  warnMissingAssets(currentMissingAssets);
  const created = createLottieAnimation(seq, currentSettings.autoplay);
  if (recentPage && !recentPage.hidden) {
    renderRecentFiles();
  }
  return created;
}

document.addEventListener('DOMContentLoaded', init);

function init() {
  services = window.services;
  darkMode = ui.createDarkModeController(() => (services ? services.isDarkColors() : null));
  darkMode.init();
  currentSettings = services ? services.loadSettings() : currentSettings;
  syncUIWithSettings();
  setPlaybackEnabled(false);
  updateShortcutHint();
  bindAppTips();
  setupEventListeners();
  setupDropZone();

  if (services && typeof services.onPluginEnter === 'function') {
    services.onPluginEnter(handlePluginEnter);
  }
  if (services && typeof services.onPluginOut === 'function') {
    services.onPluginOut(handlePluginOut);
  }
}

function setupEventListeners() {
  openFileBtn.addEventListener('click', handleOpenFile);
  openUrlBtn.addEventListener('click', showUrlInputModal);
  loadUrlBtn.addEventListener('click', () => handleLoadUrl());
  cancelUrlBtn.addEventListener('click', hideUrlInputModal);
  urlInputModal.addEventListener('click', (e) => {
    if (e.target === urlInputModal) hideUrlInputModal();
  });

  lottieUrlInput.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229) return;
    if (e.key === 'Enter' && isUrlModalOpen()) {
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

  speedRange.addEventListener('pointerdown', (e) => {
    if (isPointerOnSpeedResetMark(e.clientX)) {
      e.preventDefault();
      resetSpeedToDefault();
      return;
    }
    isDraggingSpeed = true;
    if (speedResetMark) speedResetMark.classList.remove('is-hover');
  });
  window.addEventListener('pointerup', () => {
    isDraggingSpeed = false;
  });
  window.addEventListener('pointercancel', () => {
    isDraggingSpeed = false;
  });
  speedRange.addEventListener('mousemove', (e) => {
    if (!speedResetMark) return;
    speedResetMark.classList.toggle('is-hover', !isDraggingSpeed && isPointerOnSpeedResetMark(e.clientX));
  });
  speedRange.addEventListener('mouseleave', () => {
    if (speedResetMark) speedResetMark.classList.remove('is-hover');
  });
  speedRange.addEventListener('input', updateSpeed);
  speedRange.addEventListener('change', () => {
    updateSpeed();
    persistSettings();
  });
  if (speedResetMark) {
    speedResetMark.addEventListener('click', resetSpeedToDefault);
  }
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

  if (clearRecentBtn) {
    clearRecentBtn.addEventListener('click', () => {
      services.clearRecentFiles();
      renderRecentFiles();
      ui.showToast('已清空最近打开');
    });
  }

  if (clearMissingRecentBtn) {
    clearMissingRecentBtn.addEventListener('click', () => {
      const result = services.clearMissingRecentFiles();
      renderRecentFiles();
      if (result.removed > 0) {
        ui.showToast(`已清除 ${result.removed} 个失效文件`);
      } else {
        ui.showToast('没有失效文件');
      }
    });
  }

  if (recentBtn) {
    recentBtn.addEventListener('click', showRecentPage);
  }
  if (recentBackBtn) {
    recentBackBtn.addEventListener('click', hideRecentPage);
  }

  let escConsumed = false;

  const stopKeyEvent = (e) => {
    e.preventDefault();
    e.stopPropagation();
    e.stopImmediatePropagation();
  };

  const consumeEscapeEvent = (e) => {
    escConsumed = true;
    stopKeyEvent(e);
  };

  window.addEventListener('keydown', (e) => {
    if (e.isComposing || e.keyCode === 229 || !isEscapeKey(e)) return;
    if (escConsumed) {
      if (e.repeat) {
        stopKeyEvent(e);
        return;
      }
      escConsumed = false;
    }
    if (isRecentPageOpen()) {
      consumeEscapeEvent(e);
      hideRecentPage();
      return;
    }
    if (isUrlModalOpen()) {
      consumeEscapeEvent(e);
      if (!isBusy) hideUrlInputModal();
    }
  }, true);

  window.addEventListener('keyup', (e) => {
    if (!escConsumed || !isEscapeKey(e)) return;
    escConsumed = false;
    stopKeyEvent(e);
  }, true);

  window.addEventListener('blur', () => {
    escConsumed = false;
  });

  document.addEventListener('keydown', handleKeyboardShortcut);
}

function isEscapeKey(e) {
  return e.key === 'Escape' || e.code === 'Escape' || e.keyCode === 27;
}

function isRecentPageOpen() {
  return !!(recentPage && !recentPage.hidden);
}

function isUrlModalOpen() {
  return !!(urlInputModal && urlInputModal.classList.contains('active'));
}

function focusOverlay(el) {
  if (services && typeof services.subInputBlur === 'function') {
    services.subInputBlur();
  }
  if (el) {
    if (!el.hasAttribute('tabindex')) {
      el.setAttribute('tabindex', '-1');
    }
    el.focus({ preventScroll: true });
  }
}

function showRecentPage() {
  if (isBusy) return;
  hideUrlInputModal();
  renderRecentFiles();
  if (recentPage) {
    recentPage.hidden = false;
    focusOverlay(recentPage);
  }
}

function hideRecentPage() {
  if (recentPage) recentPage.hidden = true;
}

function handleKeyboardShortcut(e) {
  if (e.code === 'Tab' || e.key === 'Tab') {
    e.preventDefault();
    return;
  }
  if (isRecentPageOpen() || isUrlModalOpen()) {
    return;
  }
  const tag = (e.target && e.target.tagName) || '';
  if (tag === 'TEXTAREA' || (e.target && e.target.isContentEditable)) return;
  if (tag === 'INPUT' && e.target.type !== 'range' && e.target.type !== 'checkbox') return;

  const hasPrimaryMod = (e.metaKey || e.ctrlKey) && !e.altKey;
  if (hasPrimaryMod && !e.shiftKey && e.code === 'KeyO') {
    e.preventDefault();
    if (!isBusy) handleOpenFile();
    return;
  }
  if (hasPrimaryMod && !e.shiftKey && e.code === 'KeyU') {
    e.preventDefault();
    if (!isBusy) showUrlInputModal();
    return;
  }

  if (e.code === 'Space') {
    e.preventDefault();
    if (!lottieAnimation || isBusy) return;
    togglePlayPause();
    return;
  }
  if (e.target === speedRange && (e.code === 'ArrowLeft' || e.code === 'ArrowRight')) {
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
    return;
  }

  if (e.metaKey || e.ctrlKey || e.altKey || e.shiftKey) return;

  if (e.code === 'BracketLeft') {
    e.preventDefault();
    adjustSpeedBy(-0.1);
    return;
  }
  if (e.code === 'BracketRight') {
    e.preventDefault();
    adjustSpeedBy(0.1);
    return;
  }
  if (e.code === 'KeyL') {
    e.preventDefault();
    loopToggle.checked = !loopToggle.checked;
    updateLoop();
    return;
  }
  if (e.code === 'KeyB') {
    e.preventDefault();
    cyclePresetBackgroundColor();
  }
}

function getFrameRate() {
  if (animationData && animationData.fr) return Number(animationData.fr) || 0;
  return 0;
}

function frameToTimeLabel(frame) {
  const fr = getFrameRate();
  if (!fr) return '0.00s';
  return ui.formatDuration(frame / fr);
}

function getLastFrameIndex() {
  if (lottieAnimation) {
    const total = Math.round(lottieAnimation.getDuration(true) || lottieAnimation.totalFrames || 0);
    return Math.max(0, total - 1);
  }
  return Math.max(0, Math.round(Number(frameSlider.max) || 0));
}

function getTotalDurationSec() {
  const fr = getFrameRate();
  if (!fr || !animationData) return 0;
  const start = Number.isFinite(Number(animationData.ip)) ? Number(animationData.ip) : 0;
  const end = Number.isFinite(Number(animationData.op)) ? Number(animationData.op) : 0;
  return Math.max(0, end - start) / fr;
}

function goToFrameEdge(edge) {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;
  if (isPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
  const max = getLastFrameIndex();
  const target = edge === 'end' ? max : 0;
  lottieAnimation.goToAndStop(target, true);
  hasCompleted = edge === 'end' && max > 0;
  updateFrameInfo();
}

function stepFrame(delta) {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;
  if (isPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
  const max = getLastFrameIndex();
  const current = Math.round(lottieAnimation.currentFrame || 0);
  const next = Math.max(0, Math.min(max, current + delta));
  lottieAnimation.goToAndStop(next, true);
  hasCompleted = max > 0 && next >= max;
  updateFrameInfo();
}

function handleSliderPointerDown() {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;
  isDraggingSlider = true;
  sliderWasPlaying = isPlaying;
  if (sliderWasPlaying) {
    lottieAnimation.pause();
    isPlaying = false;
    updatePlayPauseButtonState();
  }
  window.addEventListener('pointerup', handleSliderPointerUp);
  window.addEventListener('pointercancel', handleSliderPointerUp);
}

function handleSliderInput() {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;
  const max = getLastFrameIndex();
  const targetFrame = Math.max(0, Math.min(max, parseInt(frameSlider.value, 10) || 0));
  lottieAnimation.goToAndStop(targetFrame, true);
  currentFrameEl.textContent = String(targetFrame);
  if (currentTimeEl) currentTimeEl.textContent = frameToTimeLabel(targetFrame);
  hasCompleted = max > 0 && targetFrame >= max;
}

function handleSliderPointerUp() {
  if (!isDraggingSlider) return;
  isDraggingSlider = false;
  window.removeEventListener('pointerup', handleSliderPointerUp);
  window.removeEventListener('pointercancel', handleSliderPointerUp);
  if (!lottieAnimation) {
    sliderWasPlaying = false;
    return;
  }
  if (sliderWasPlaying) {
    if (!currentSettings.loop && hasCompleted) {
      isPlaying = false;
      updatePlayPauseButtonState();
    } else {
      hasCompleted = false;
      lottieAnimation.play();
      isPlaying = true;
      updatePlayPauseButtonState();
    }
  }
  sliderWasPlaying = false;
}

function stripExternalAssetsForBrowserFallback(jsonData) {
  const data = cloneForLottie(jsonData);
  const missing = [];
  if (!Array.isArray(data.assets)) return { data, missing };
  for (const asset of data.assets) {
    if (!asset || typeof asset !== 'object' || asset.layers || !asset.p) continue;
    if (asset.e === 1) continue;
    const p = String(asset.p).trim();
    const u = String(asset.u || '').trim();
    if (p.startsWith('data:image/')) continue;
    if (/^https?:\/\//i.test(p) || /^https?:\/\//i.test(u)) continue;
    missing.push(`${u}${p}`.replace(/\\/g, '/'));
    asset.u = '';
    asset.p = '';
  }
  return { data, missing };
}

async function loadDroppedFileTextFallback(file) {
  if (file.size > MAX_FALLBACK_DROP_BYTES) {
    ui.showError('文件体积超出限制');
    return;
  }
  const seq = beginLoad('加载 Lottie 文件...');
  try {
    const text = (await file.text()).replace(/^\uFEFF/, '');
    if (seq !== loadSeq) return;
    let jsonData;
    try {
      jsonData = JSON.parse(text);
    } catch (e) {
      ui.showError('无效的 JSON 文件');
      return;
    }
    if (!ui.isLottieJson(jsonData)) {
      ui.showError('不是有效的 Lottie 动画文件');
      return;
    }
    const { data, missing } = stripExternalAssetsForBrowserFallback(jsonData);
    ui.stripLottieExpressions(data);
    applyLoadedAnimation(
      seq,
      data,
      { type: 'file', path: null, url: null, name: file.name || 'animation.json' },
      missing
    );
  } catch (e) {
    if (seq !== loadSeq) return;
    ui.showError((e && e.message) || '加载失败');
  } finally {
    finishLoad(seq);
  }
}

function loadDroppedFile(file) {
  if (!file || !isJsonPath(file.name)) {
    ui.showError('请选择有效的 Lottie JSON 文件');
    return;
  }

  const seq = beginLoad('加载 Lottie 文件...');
  const result = services.loadDroppedLottieFile(file);

  if (result.code === 'NO_LOCAL_PATH') {
    finishLoad(seq);
    loadDroppedFileTextFallback(file);
    return;
  }

  if (result.success) {
    applyLoadedAnimation(
      seq,
      result.data,
      {
        type: 'file',
        path: result.filePath || null,
        url: null,
        name: result.fileName || file.name
      },
      result.missingAssets
    );
  } else {
    ui.showError(result.message || '加载失败');
  }

  finishLoad(seq);
}

function setupDropZone() {
  window.addEventListener('dragover', (e) => {
    e.preventDefault();
  });
  window.addEventListener('drop', (e) => {
    e.preventDefault();
  });

  let dragDepth = 0;

  lottieContainer.addEventListener('dragenter', (e) => {
    e.preventDefault();
    dragDepth += 1;
    lottieContainer.classList.add('drag-over');
  });

  lottieContainer.addEventListener('dragover', (e) => {
    e.preventDefault();
    lottieContainer.classList.add('drag-over');
  });

  lottieContainer.addEventListener('dragleave', () => {
    dragDepth = Math.max(0, dragDepth - 1);
    if (dragDepth === 0) {
      lottieContainer.classList.remove('drag-over');
    }
  });

  lottieContainer.addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    lottieContainer.classList.remove('drag-over');
    if (isBusy) return;

    if (e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files.length > 0) {
      loadDroppedFile(e.dataTransfer.files[0]);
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
  if (services && typeof services.subInputBlur === 'function') {
    services.subInputBlur();
  }
  lottieUrlInput.focus();
}

function hideUrlInputModal() {
  urlInputModal.classList.remove('active');
  lottieUrlInput.value = '';
}

function handleLoadUrl(urlOverride = null, options = {}) {
  if (isBusy && !options.force) return;

  const fromModal = urlOverride === null;
  const url = String(fromModal ? lottieUrlInput.value : urlOverride || '').trim();
  if (!url) {
    ui.showError('请输入有效的 URL');
    return;
  }

  if (!isHttpUrl(url)) {
    ui.showError('仅支持 http 或 https 链接');
    return;
  }

  const seq = beginLoad('加载网络 Lottie 文件...');

  services.loadLottieFromUrl(url)
    .then((result) => {
      if (seq !== loadSeq || (result && result.aborted)) return;
      if (result.success) {
        applyLoadedAnimation(
          seq,
          result.data,
          {
            type: 'url',
            path: null,
            url: result.fileUrl || url,
            name: result.fileName || 'animation.json'
          },
          result.missingAssets
        );
        if (fromModal) hideUrlInputModal();
      } else {
        ui.showError(result.message || '加载失败');
      }
    })
    .catch((error) => {
      if (seq !== loadSeq) return;
      ui.showError((error && error.message) || '加载失败');
    })
    .finally(() => {
      finishLoad(seq);
    });
}

function loadLottieFile(filePath) {
  const seq = beginLoad('加载 Lottie 文件...');
  const result = services.loadLottieFile(filePath);

  if (result.success) {
    applyLoadedAnimation(
      seq,
      result.data,
      {
        type: 'file',
        path: result.filePath || filePath,
        url: null,
        name: result.fileName
      },
      result.missingAssets
    );
  } else {
    ui.showError(result.message || '加载失败');
    if (result.code === 'NOT_FOUND' && recentPage && !recentPage.hidden) {
      renderRecentFiles();
    }
  }

  finishLoad(seq);
}

function displayFileInfo() {
  const info = ui.extractLottieInfo(animationData, currentSource, currentMissingAssets);
  if (!info) return;

  const lastFrame = Math.max(0, Math.round(info.totalFrames) - 1);
  totalFramesEl.textContent = String(lastFrame);
  frameSlider.min = 0;
  frameSlider.max = lastFrame;
  resetFrameInfo();
  if (totalTimeEl) totalTimeEl.textContent = ui.formatDuration(info.durationSec);

  const table = document.createElement('table');
  const rows = [
    { label: '文件名', value: info.fileName, title: info.filePath || info.fileUrl || info.fileName },
    { label: '尺寸', value: `${info.width} × ${info.height}` },
    { label: '帧率', value: `${info.frameRate} fps` },
    { label: '总帧数', value: info.totalFrames },
    { label: '时长', value: ui.formatDuration(info.durationSec) },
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

  fileInfoContent.replaceChildren(table);

  const actions = document.createElement('div');
  actions.className = 'file-actions';

  if (currentSource.path) {
    const revealBtn = document.createElement('button');
    revealBtn.type = 'button';
    revealBtn.className = 'btn btn-sm';
    revealBtn.textContent = '打开所在目录';
    revealBtn.addEventListener('click', () => {
      if (!services.showInFolder(currentSource.path)) {
        ui.showError('当前环境不支持打开所在目录');
      }
    });
    actions.appendChild(revealBtn);

    const copyPathBtn = document.createElement('button');
    copyPathBtn.type = 'button';
    copyPathBtn.className = 'btn btn-sm';
    copyPathBtn.textContent = '复制路径';
    copyPathBtn.addEventListener('click', () => {
      if (services.copyText(currentSource.path)) {
        ui.showToast('已复制路径');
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
        ui.showToast('已复制链接');
      }
    });
    actions.appendChild(copyUrlBtn);
  }

  if (actions.childNodes.length) {
    fileInfoContent.appendChild(actions);
  }
}

function renderRecentFiles() {
  if (!recentListEl || !services) return;
  const list = services.getRecentFiles();
  recentListEl.replaceChildren();

  const hasItems = list.length > 0;
  const missingCount = list.filter((item) => item.type === 'file' && !item.exists).length;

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
    const exists = isUrl ? true : !!item.exists;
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
        ui.showError('文件不存在，已从最近打开中移除');
        services.removeRecentItem(item);
        renderRecentFiles();
        return;
      }
      hideRecentPage();
      if (isUrl) {
        handleLoadUrl(item.url, { force: true });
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

    const timeText = ui.formatOpenedAt(item.openedAt);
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

function createLottieAnimation(seq, shouldAutoplay = null) {
  try {
    destroyCurrentAnimation();
    resetFrameInfo();
    animationUserInteracted = false;

    const autoplay = shouldAutoplay !== null ? !!shouldAutoplay : !!currentSettings.autoplay;
    if (!animationData) {
      setPlaybackEnabled(false);
      return false;
    }

    const anim = lottie.loadAnimation({
      container: lottieStage || lottieContainer,
      renderer: 'svg',
      loop: currentSettings.loop,
      autoplay: false,
      animationData: cloneForLottie(animationData),
      rendererSettings: {
        preserveAspectRatio: 'xMidYMid meet',
        clearCanvas: false,
        progressiveLoad: true,
        hideOnTransparent: true
      }
    });

    lottieAnimation = anim;
    anim.setSpeed(currentSettings.speed);
    updateContainerBackground();

    anim.addEventListener('enterFrame', () => {
      if (anim !== lottieAnimation) return;
      updateFrameInfo();
    });

    anim.addEventListener('DOMLoaded', () => {
      try {
        if (anim !== lottieAnimation || seq !== loadSeq) return;
        const lastFrame = getLastFrameIndex();
        frameSlider.max = lastFrame;
        totalFramesEl.textContent = String(lastFrame);
        if (!animationUserInteracted) {
          anim.goToAndStop(0, true);
          updateFrameInfo();
          if (autoplay) {
            anim.play();
            isPlaying = true;
            updatePlayPauseButtonState();
          }
        }
      } catch (e) {
        console.error('DOMLoaded 处理失败:', e);
      }
    });

    anim.addEventListener('complete', () => {
      try {
        if (anim !== lottieAnimation) return;
        if (currentSettings.loop && isPlaying && getLastFrameIndex() > 0) {
          applyAnimationLoop(anim, true);
          hasCompleted = false;
          anim.goToAndPlay(0, true);
          updatePlayPauseButtonState();
          return;
        }
        isPlaying = false;
        hasCompleted = true;
        updatePlayPauseButtonState();
        updateFrameInfo();
      } catch (e) {
        console.error('complete 处理失败:', e);
      }
    });

    anim.addEventListener('error', (error) => {
      if (anim !== lottieAnimation) return;
      console.error('Lottie 动画错误:', error);
      ui.showError('动画播放出错，请重新加载文件');
    });

    hasCompleted = false;
    isPlaying = false;
    updatePlayPauseButtonState();
    setPlaybackEnabled(true);
    if (lottieContainer) lottieContainer.classList.add('has-animation');
    return true;
  } catch (error) {
    console.error('创建动画失败:', error);
    ui.showError('创建动画失败，请重新加载文件');
    resetPreviewState();
    return false;
  }
}

function resetFrameInfo() {
  frameSlider.value = 0;
  currentFrameEl.textContent = '0';
  if (currentTimeEl) currentTimeEl.textContent = '0.00s';
  if (totalTimeEl) totalTimeEl.textContent = ui.formatDuration(getTotalDurationSec());
}

function updateFrameInfo() {
  if (!lottieAnimation) return;
  const max = getLastFrameIndex();
  const currentFrame = Math.max(0, Math.min(max, Math.round(lottieAnimation.currentFrame || 0)));
  currentFrameEl.textContent = String(currentFrame);
  frameSlider.value = currentFrame;
  if (currentTimeEl) currentTimeEl.textContent = frameToTimeLabel(currentFrame);
  if (totalTimeEl) totalTimeEl.textContent = ui.formatDuration(getTotalDurationSec());
}

function togglePlayPause() {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;

  try {
    if (isPlaying) {
      lottieAnimation.pause();
      isPlaying = false;
    } else {
      const lastFrame = getLastFrameIndex();
      const nearEnd = hasCompleted || (lastFrame > 0 && lottieAnimation.currentFrame >= lastFrame);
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

const PLAY_ICON = 'M6.5 6.2c0-1.15 1.24-1.87 2.24-1.3l9.95 5.8c.98.57.98 2.03 0 2.6l-9.95 5.8c-1 .57-2.24-.15-2.24-1.3V6.2Z';
const PAUSE_ICON = 'M7.5 5h1.5A1.5 1.5 0 0 1 10.5 6.5v11A1.5 1.5 0 0 1 9 19H7.5A1.5 1.5 0 0 1 6 17.5v-11A1.5 1.5 0 0 1 7.5 5ZM15 5h1.5A1.5 1.5 0 0 1 18 6.5v11A1.5 1.5 0 0 1 16.5 19H15a1.5 1.5 0 0 1-1.5-1.5v-11A1.5 1.5 0 0 1 15 5Z';

function updatePlayPauseButtonState() {
  const label = isPlaying ? '暂停' : '播放';
  playPauseBtn.setAttribute('data-tip', label);
  playPauseBtn.setAttribute('aria-label', label);
  const path = playPauseBtn.querySelector('path');
  if (path) path.setAttribute('d', isPlaying ? PAUSE_ICON : PLAY_ICON);
}

function stopAnimation() {
  if (!lottieAnimation) return;
  animationUserInteracted = true;
  pausedByPluginOut = false;
  lottieAnimation.stop();
  lottieAnimation.goToAndStop(0, true);
  isPlaying = false;
  hasCompleted = false;
  updatePlayPauseButtonState();
  updateFrameInfo();
}

function getSpeedTrackX(value) {
  if (!speedRange) return 0;
  const rect = speedRange.getBoundingClientRect();
  const min = parseFloat(speedRange.min) || 0.1;
  const max = parseFloat(speedRange.max) || 3;
  const ratio = (value - min) / (max - min);
  return rect.left + 7 + (rect.width - 14) * ratio;
}

function isPointerOnSpeedResetMark(clientX) {
  if (!speedResetMark || speedResetMark.hidden || !speedRange) return false;
  const markX = getSpeedTrackX(1);
  const distToMark = Math.abs(clientX - markX);
  if (distToMark > 7) return false;
  const thumbX = getSpeedTrackX(currentSettings.speed);
  const distToThumb = Math.abs(clientX - thumbX);
  return distToMark < distToThumb;
}

function resetSpeedToDefault() {
  speedRange.value = '1.0';
  updateSpeed();
  persistSettings();
  hideTip();
}

function adjustSpeedBy(delta) {
  const next = Math.min(3.0, Math.max(0.1, Math.round((currentSettings.speed + delta) * 10) / 10));
  if (Math.abs(next - currentSettings.speed) < 0.001) return;
  speedRange.value = next.toFixed(1);
  updateSpeed();
  persistSettings();
}

function updateSpeedResetMark(speed) {
  if (!speedResetMark) return;
  const isDefault = Math.abs(Number(speed) - 1) < 0.001;
  speedResetMark.hidden = isDefault;
  if (isDefault) speedResetMark.classList.remove('is-hover');
}

function updateSpeed() {
  const raw = parseFloat(speedRange.value);
  const speed = Number.isFinite(raw) ? Math.min(3.0, Math.max(0.1, Math.round(raw * 10) / 10)) : 1;
  speedRange.value = speed.toFixed(1);
  speedValue.textContent = `${speed.toFixed(1)}x`;
  currentSettings.speed = speed;
  updateSpeedResetMark(speed);
  if (lottieAnimation) lottieAnimation.setSpeed(speed);
}

function applyAnimationLoop(anim, loop) {
  if (!anim) return;
  const enabled = !!loop;
  if (typeof anim.setLoop === 'function') {
    anim.setLoop(enabled);
  }
  anim.loop = enabled;
}

function updateLoop() {
  const loop = loopToggle.checked;
  currentSettings.loop = loop;
  persistSettings();
  applyAnimationLoop(lottieAnimation, loop);
}

function updateAutoplay() {
  currentSettings.autoplay = autoplayToggle.checked;
  persistSettings();
}

function updateBackgroundColorFromPicker() {
  const newColor = bgColorPicker.value;
  currentSettings.backgroundColor = newColor;
  updateCustomColorButton(newColor);
  updateContainerBackground();
  persistSettings();
}

function setPresetBackgroundColor(color) {
  currentSettings.backgroundColor = color;
  if (!isTransparentBg(color)) {
    bgColorPicker.value = color;
  }
  resetCustomColorButton();
  updateContainerBackground();
  persistSettings();
}

function cyclePresetBackgroundColor() {
  const bg = currentSettings.backgroundColor;
  const current = isTransparentBg(bg) ? 'transparent' : String(bg).trim().toLowerCase();
  const idx = PRESET_BG_COLORS.findIndex((c) => c.toLowerCase() === current);
  const next = PRESET_BG_COLORS[(idx + 1) % PRESET_BG_COLORS.length];
  setPresetBackgroundColor(next);
}

function updateActiveColorPreset() {
  const bg = currentSettings.backgroundColor;
  const customBtn = document.getElementById('customColorBtn');
  const isCustomActive = !!(customBtn && !customBtn.classList.contains('custom-color'));
  const target = isTransparentBg(bg) ? 'transparent' : String(bg).trim().toLowerCase();

  document.querySelectorAll('.color-preset[data-color]').forEach((preset) => {
    const presetColor = String(preset.getAttribute('data-color') || '').trim().toLowerCase();
    const matched = !isCustomActive && presetColor === target;
    preset.classList.toggle('is-active', matched);
    preset.setAttribute('aria-pressed', matched ? 'true' : 'false');
  });

  if (customBtn) {
    customBtn.classList.toggle('is-active', isCustomActive);
  }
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
  updateActiveColorPreset();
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
  speedRange.value = Number(currentSettings.speed).toFixed(1);
  speedValue.textContent = `${Number(currentSettings.speed).toFixed(1)}x`;
  updateSpeedResetMark(currentSettings.speed);

  const bg = currentSettings.backgroundColor;
  if (isTransparentBg(bg)) {
    resetCustomColorButton();
  } else {
    bgColorPicker.value = bg;
    const isPreset = PRESET_BG_COLORS.some((c) => c !== 'transparent' && c.toLowerCase() === String(bg).toLowerCase());
    if (isPreset) resetCustomColorButton();
    else updateCustomColorButton(bg);
  }
  updateContainerBackground();
}

function handlePluginEnter({ code, type, payload }) {
  hideRecentPage();
  hideUrlInputModal();
  hideTip();
  if (darkMode) {
    darkMode.init();
    darkMode.apply();
  }

  if (code === 'lottie_preview_file' && type === 'files') {
    pausedByPluginOut = false;
    if (payload && payload.length > 0 && payload[0].isFile && isJsonPath(payload[0].path)) {
      loadLottieFile(payload[0].path);
    } else {
      ui.showError('请选择有效的 Lottie JSON 文件');
    }
  } else if (code === 'lottie_preview_link' && type === 'regex') {
    pausedByPluginOut = false;
    if (payload && typeof payload === 'string' && isHttpUrl(payload) && /\.json(\?.*)?(#.*)?$/i.test(payload)) {
      handleLoadUrl(payload, { force: true });
    } else {
      ui.showError('请提供有效的 Lottie JSON 链接');
    }
  } else if (pausedByPluginOut && lottieAnimation && !hasCompleted) {
    pausedByPluginOut = false;
    lottieAnimation.play();
    isPlaying = true;
    updatePlayPauseButtonState();
  }
}

function handlePluginOut(isKill) {
  hideTip();
  if (darkMode) darkMode.teardown();
  if (isKill) {
    loadSeq += 1;
    if (services && typeof services.cancelPendingLoad === 'function') {
      services.cancelPendingLoad();
    }
    setBusy(false);
    ui.removeLoading();
    resetPreviewState();
    return;
  }
  if (isPlaying && lottieAnimation) {
    lottieAnimation.pause();
    isPlaying = false;
    pausedByPluginOut = true;
    updatePlayPauseButtonState();
  }
}
