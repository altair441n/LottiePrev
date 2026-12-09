(function (root, factory) {
  const api = factory();
  if (typeof module !== 'undefined' && module.exports) {
    module.exports = api;
  }
  if (root && typeof root === 'object') {
    root.LottiePrevUI = api;
  }
})(typeof window !== 'undefined' ? window : globalThis, function () {
  function compactText(text) {
    return String(text || '').replace(/\s+/g, ' ').trim();
  }

  function formatLoadError(text, fallback) {
    const raw = compactText(text);
    if (/ENOTFOUND|getaddrinfo|ERR_NAME_NOT_RESOLVED/i.test(raw)) {
      return '无法解析域名，请检查网络或 URL';
    }
    if (/ECONNREFUSED/i.test(raw)) return '连接被拒绝，目标服务可能未开启';
    if (/ECONNRESET|ECONNABORTED|socket hang up/i.test(raw)) {
      return '连接被重置，请检查网络或代理设置';
    }
    if (/ETIMEDOUT|ESOCKETTIMEDOUT|timeout/i.test(raw)) return '连接超时，请稍后重试';
    if (/ENETUNREACH|EHOSTUNREACH|network is unreachable/i.test(raw)) {
      return '网络不可达，请检查网络连接';
    }
    if (/Failed to fetch/i.test(raw)) {
      return '网络请求失败，请检查网络连接或代理设置';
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
    if (/文件体积超出限制/i.test(raw)) return '文件体积超出安全限制，无法加载';
    if (/仅支持 http 或 https 链接|重定向地址协议不受支持/i.test(raw)) {
      return '仅支持 http 或 https 网络链接';
    }
    return raw || fallback || '加载失败';
  }

  function formatDuration(seconds) {
    if (typeof seconds !== 'number' || !Number.isFinite(seconds) || seconds < 0) {
      return '0.00s';
    }
    if (seconds < 10) return `${seconds.toFixed(2)}s`;
    return `${seconds.toFixed(1)}s`;
  }

  function formatOpenedAt(ts) {
    const time = Number(ts);
    if (!time || !Number.isFinite(time)) return '';
    const d = new Date(time);
    if (Number.isNaN(d.getTime())) return '';
    const pad = (n) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
  }

  function isLottieJson(jsonData) {
    return !!(
      jsonData &&
      typeof jsonData === 'object' &&
      !Array.isArray(jsonData) &&
      jsonData.v &&
      Array.isArray(jsonData.layers)
    );
  }

  function formatFrameCount(value) {
    if (!Number.isFinite(value) || value < 0) return 0;
    if (Math.abs(value - Math.round(value)) < 0.001) return Math.round(value);
    return Number(value.toFixed(2));
  }

  function stripLottieExpressions(node) {
    if (!node || typeof node !== 'object') return node;
    if (Array.isArray(node)) {
      for (let i = 0; i < node.length; i++) {
        stripLottieExpressions(node[i]);
      }
      return node;
    }
    if (Object.prototype.hasOwnProperty.call(node, 'k') && typeof node.x === 'string') {
      delete node.x;
    }
    const keys = Object.keys(node);
    for (let i = 0; i < keys.length; i++) {
      const val = node[keys[i]];
      if (val && typeof val === 'object') {
        stripLottieExpressions(val);
      }
    }
    return node;
  }

  function extractLottieInfo(animationData, source = {}, missingAssets = []) {
    if (!isLottieJson(animationData)) {
      return null;
    }

    const startFrame = Number.isFinite(Number(animationData.ip)) ? Number(animationData.ip) : 0;
    const endFrame = Number.isFinite(Number(animationData.op)) ? Number(animationData.op) : 0;
    const rawTotalFrames = Math.max(0, endFrame - startFrame);
    const totalFrames = formatFrameCount(rawTotalFrames);
    const rawFr = Number(animationData.fr);
    const frameRate = Number.isFinite(rawFr) && rawFr > 0 ? rawFr : 0;
    const durationSec = frameRate > 0 ? rawTotalFrames / frameRate : 0;
    const width = Number.isFinite(Number(animationData.w)) ? Number(animationData.w) : 0;
    const height = Number.isFinite(Number(animationData.h)) ? Number(animationData.h) : 0;

    let fileName = source && source.name ? String(source.name) : null;
    if (!fileName && source && source.path) {
      fileName = String(source.path).split(/[\\/]/).pop() || 'animation.json';
    }
    if (!fileName && source && source.url) {
      fileName = String(source.url).split('/').pop().split('?')[0] || 'animation.json';
    }

    return {
      version: String(animationData.v),
      frameRate: formatFrameCount(frameRate),
      width,
      height,
      totalFrames,
      durationSec,
      startFrame,
      endFrame,
      layers: animationData.layers.length,
      assets: Array.isArray(animationData.assets) ? animationData.assets.length : 0,
      missingAssets: Array.isArray(missingAssets) ? missingAssets.slice() : [],
      fileName: fileName || 'animation.json',
      filePath: (source && source.path) || null,
      fileUrl: (source && source.url) || null
    };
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

  function showError(message, duration = 3000) {
    document.querySelectorAll('.error-toast, .toast').forEach((el) => el.remove());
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
    document.querySelectorAll('.error-toast, .toast').forEach((el) => el.remove());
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

  function createDarkModeController(getIsDark) {
    let mediaQuery = null;
    let bound = false;

    function detectDark() {
      if (typeof getIsDark === 'function') {
        const value = getIsDark();
        if (typeof value === 'boolean') return value;
      }
      return !!(window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches);
    }

    function apply() {
      if (document && document.body) {
        document.body.classList.toggle('dark-mode', detectDark());
      }
    }

    function init() {
      teardown();
      apply();
      if (window.matchMedia) {
        mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
        mediaQuery.addEventListener('change', apply);
      }
      window.addEventListener('focus', apply);
      bound = true;
    }

    function teardown() {
      if (mediaQuery) {
        mediaQuery.removeEventListener('change', apply);
        mediaQuery = null;
      }
      if (bound) {
        window.removeEventListener('focus', apply);
        bound = false;
      }
    }

    return { init, apply, teardown };
  }

  return {
    compactText,
    formatLoadError,
    formatDuration,
    formatOpenedAt,
    isLottieJson,
    stripLottieExpressions,
    extractLottieInfo,
    showLoading,
    removeLoading,
    showError,
    showToast,
    createDarkModeController
  };
});
