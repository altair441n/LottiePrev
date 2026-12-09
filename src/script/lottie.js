const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');
const {
  MAX_LOCAL_JSON_BYTES,
  MAX_REMOTE_JSON_BYTES,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_EMBEDDED_BYTES,
  MAX_REMOTE_ASSETS,
  mimeFromExt,
  resolveSafeImageMime,
  normalizeLocalJsonPath,
  resolveContainedAssetPath,
  validateHttpUrl,
  isUnsafeAssetScheme,
  stripLottieExpressions
} = require('./security.js');

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15000;
const EMBED_TOTAL_TIMEOUT_MS = 30000;

function isLottieJson(jsonData) {
  return !!(
    jsonData &&
    typeof jsonData === 'object' &&
    !Array.isArray(jsonData) &&
    jsonData.v &&
    Array.isArray(jsonData.layers)
  );
}

function needsExternalImage(asset) {
  if (!asset || typeof asset !== 'object' || asset.layers || !asset.p) return false;
  if (asset.e === 1) return false;
  const p = String(asset.p).trim();
  const u = String(asset.u || '').trim();
  if (p.startsWith('data:')) return false;
  if (/^https?:\/\//i.test(p) || /^https?:\/\//i.test(u)) return false;
  return true;
}

function cloneAnimationData(jsonData) {
  return JSON.parse(JSON.stringify(jsonData));
}

function sanitizeDirectAsset(asset, missing) {
  if (!asset || typeof asset !== 'object' || asset.layers) return;
  const u = typeof asset.u === 'string' ? asset.u : '';
  const p = typeof asset.p === 'string' ? asset.p : '';
  if (isUnsafeAssetScheme(u) || isUnsafeAssetScheme(p)) {
    const label = `${u}${p}`.replace(/\\/g, '/');
    asset.u = '';
    asset.p = '';
    asset.e = 0;
    if (label) missing.push(label);
  }
}

/**
 * 读取同目录及子目录下的外部图片并以 data URL 嵌入 JSON，严格限制目录边界、扩展名与体积。
 */
function embedLocalImageAssets(jsonData, jsonFilePath, options = {}) {
  const maxImageBytes = options.maxImageBytes || MAX_IMAGE_BYTES;
  const maxTotalBytes = options.maxTotalBytes || MAX_TOTAL_EMBEDDED_BYTES;
  const baseDir = path.dirname(jsonFilePath);
  const data = cloneAnimationData(jsonData);
  const missing = [];
  let totalEmbedded = 0;

  if (!Array.isArray(data.assets)) {
    return { data, missing };
  }

  for (const asset of data.assets) {
    if (!needsExternalImage(asset)) {
      sanitizeDirectAsset(asset, missing);
      continue;
    }

    const resolved = resolveContainedAssetPath(baseDir, asset.u, asset.p);
    if (!resolved.ok) {
      asset.u = '';
      asset.p = '';
      missing.push(resolved.displayPath);
      continue;
    }

    if (resolved.size > maxImageBytes || totalEmbedded + resolved.size > maxTotalBytes) {
      asset.u = '';
      asset.p = '';
      missing.push(resolved.displayPath);
      continue;
    }

    try {
      const buf = fs.readFileSync(resolved.fullPath);
      if (buf.length > maxImageBytes || totalEmbedded + buf.length > maxTotalBytes) {
        asset.u = '';
        asset.p = '';
        missing.push(resolved.displayPath);
        continue;
      }
      const mime = mimeFromExt(resolved.ext);
      if (!mime) {
        asset.u = '';
        asset.p = '';
        missing.push(resolved.displayPath);
        continue;
      }
      totalEmbedded += buf.length;
      asset.p = `data:${mime};base64,${buf.toString('base64')}`;
      asset.u = '';
      asset.e = 1;
    } catch (error) {
      asset.u = '';
      asset.p = '';
      missing.push(resolved.displayPath);
    }
  }

  return { data, missing };
}

function requestBufferOnce(url, options = {}) {
  const maxBytes = options.maxBytes || MAX_REMOTE_JSON_BYTES;
  const timeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;
  const signal = options.signal || null;

  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve({ ok: false, aborted: true, message: '请求已取消' });
      return;
    }

    const checked = validateHttpUrl(url);
    if (!checked.ok) {
      resolve({ ok: false, message: checked.message });
      return;
    }

    const client = checked.parsed.protocol === 'https:' ? https : http;
    let settled = false;
    let req = null;
    let hardTimer = null;

    const cleanup = () => {
      if (hardTimer) {
        clearTimeout(hardTimer);
        hardTimer = null;
      }
      if (signal) {
        signal.removeEventListener('abort', onAbort);
      }
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onAbort = () => {
      if (req) req.destroy();
      finish({ ok: false, aborted: true, message: '请求已取消' });
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    req = client.get(checked.url, (response) => {
      const status = response.statusCode || 0;

      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.resume();
        if (!location) {
          finish({ ok: false, message: `获取失败，状态码: ${status}` });
          return;
        }
        try {
          const nextUrl = new URL(location, checked.url).href;
          const nextChecked = validateHttpUrl(nextUrl);
          if (!nextChecked.ok) {
            finish({ ok: false, message: '重定向地址协议不受支持' });
            return;
          }
          finish({ ok: false, redirect: nextChecked.url });
        } catch (e) {
          finish({ ok: false, message: '重定向地址无效' });
        }
        return;
      }

      if (status < 200 || status >= 300) {
        response.resume();
        finish({ ok: false, message: `获取失败，状态码: ${status}` });
        return;
      }

      const contentLength = Number(response.headers['content-length']);
      if (Number.isFinite(contentLength) && contentLength > maxBytes) {
        response.destroy();
        req.destroy();
        finish({ ok: false, message: '文件体积超出限制' });
        return;
      }

      const chunks = [];
      let totalBytes = 0;

      response.on('data', (chunk) => {
        totalBytes += chunk.length;
        if (totalBytes > maxBytes) {
          response.destroy();
          req.destroy();
          finish({ ok: false, message: '文件体积超出限制' });
          return;
        }
        chunks.push(chunk);
      });

      response.on('end', () => {
        if (settled) return;
        finish({
          ok: true,
          buffer: Buffer.concat(chunks, totalBytes),
          contentType: response.headers['content-type'] || ''
        });
      });

      response.on('error', (error) => {
        finish({ ok: false, message: (error && error.message) || '网络请求失败' });
      });
    });

    hardTimer = setTimeout(() => {
      if (req) req.destroy();
      finish({ ok: false, message: 'timeout' });
    }, timeoutMs);

    req.setTimeout(timeoutMs, () => {
      req.destroy();
      finish({ ok: false, message: 'timeout' });
    });

    req.on('error', (error) => {
      finish({ ok: false, message: (error && error.message) || '网络请求失败' });
    });
  });
}

async function requestBufferFollow(url, options = {}) {
  const maxRedirects = options.maxRedirects != null ? options.maxRedirects : MAX_REDIRECTS;
  let current = url;

  for (let i = 0; i <= maxRedirects; i++) {
    const result = await requestBufferOnce(current, options);
    if (result.redirect) {
      if (i === maxRedirects) {
        return { ok: false, message: '重定向过多' };
      }
      current = result.redirect;
      continue;
    }
    return { ...result, finalUrl: current };
  }

  return { ok: false, message: '重定向过多' };
}

/**
 * 网络 JSON：按 JSON URL 解析相对路径，拉取外部图并嵌入，带协议/MIME/体积/数量/总时长保护。
 */
async function embedRemoteImageAssets(jsonData, jsonUrl, options = {}) {
  const maxImageBytes = options.maxImageBytes || MAX_IMAGE_BYTES;
  const maxTotalBytes = options.maxTotalBytes || MAX_TOTAL_EMBEDDED_BYTES;
  const maxAssets = options.maxAssets || MAX_REMOTE_ASSETS;
  const totalBudgetMs = options.embedTimeoutMs || EMBED_TOTAL_TIMEOUT_MS;
  const requestTimeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;
  const signal = options.signal || null;

  const data = cloneAnimationData(jsonData);
  const missing = [];
  if (!Array.isArray(data.assets)) {
    return { data, missing, aborted: false };
  }

  const deadline = Date.now() + totalBudgetMs;
  let totalEmbedded = 0;
  let fetchedCount = 0;

  for (const asset of data.assets) {
    if (signal && signal.aborted) {
      return { data, missing, aborted: true };
    }

    if (!needsExternalImage(asset)) {
      sanitizeDirectAsset(asset, missing);
      continue;
    }

    const rel = `${asset.u || ''}${asset.p}`.replace(/\\/g, '/');
    if (fetchedCount >= maxAssets) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    const remainingMs = deadline - Date.now();
    if (remainingMs <= 0) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    let imageUrl;
    try {
      imageUrl = new URL(rel, jsonUrl).href;
    } catch (e) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    const checkedImageUrl = validateHttpUrl(imageUrl);
    if (!checkedImageUrl.ok) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    fetchedCount += 1;
    const perAssetTimeout = Math.min(requestTimeoutMs, remainingMs);
    const result = await requestBufferFollow(checkedImageUrl.url, {
      maxBytes: Math.min(maxImageBytes, Math.max(1, maxTotalBytes - totalEmbedded)),
      timeoutMs: perAssetTimeout,
      signal
    });

    if (result.aborted) {
      return { data, missing, aborted: true };
    }

    if (!result.ok) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    const ext = path.extname(rel.split('?')[0].split('#')[0]).toLowerCase();
    const mime = resolveSafeImageMime(result.contentType, ext);
    if (!mime || totalEmbedded + result.buffer.length > maxTotalBytes) {
      asset.u = '';
      asset.p = '';
      missing.push(rel);
      continue;
    }

    totalEmbedded += result.buffer.length;
    asset.p = `data:${mime};base64,${result.buffer.toString('base64')}`;
    asset.u = '';
    asset.e = 1;
  }

  return { data, missing, aborted: false };
}

function loadLottieFile(filePath, options = {}) {
  const maxJsonBytes = options.maxJsonBytes || MAX_LOCAL_JSON_BYTES;
  try {
    const checked = normalizeLocalJsonPath(filePath);
    if (!checked.ok) {
      return { success: false, code: 'INVALID_PATH', message: checked.message };
    }

    const resolvedPath = checked.path;
    let stat;
    try {
      stat = fs.statSync(resolvedPath);
    } catch (e) {
      return { success: false, code: 'NOT_FOUND', message: '文件不存在' };
    }

    if (!stat.isFile()) {
      return { success: false, code: 'NOT_FILE', message: '请选择有效的 Lottie JSON 文件' };
    }

    if (stat.size > maxJsonBytes) {
      return { success: false, code: 'TOO_LARGE', message: '文件体积超出限制' };
    }

    const fileContent = fs.readFileSync(resolvedPath, 'utf8').replace(/^\uFEFF/, '');
    let jsonData;
    try {
      jsonData = JSON.parse(fileContent);
    } catch (error) {
      return { success: false, code: 'INVALID_JSON', message: '无效的 JSON 文件' };
    }

    if (!isLottieJson(jsonData)) {
      return { success: false, code: 'NOT_LOTTIE', message: '不是有效的 Lottie 动画文件' };
    }

    const embedded = embedLocalImageAssets(jsonData, resolvedPath, options);
    stripLottieExpressions(embedded.data);
    return {
      success: true,
      data: embedded.data,
      fileName: path.basename(resolvedPath),
      filePath: resolvedPath,
      missingAssets: embedded.missing
    };
  } catch (error) {
    return { success: false, code: 'READ_ERROR', message: (error && error.message) || '加载失败' };
  }
}

async function loadLottieFromUrl(url, options = {}) {
  const checked = validateHttpUrl(url);
  if (!checked.ok) {
    return { success: false, code: 'INVALID_URL', message: checked.message };
  }

  const maxJsonBytes = options.maxJsonBytes || MAX_REMOTE_JSON_BYTES;
  const result = await requestBufferFollow(checked.url, {
    maxBytes: maxJsonBytes,
    timeoutMs: options.timeoutMs || REQUEST_TIMEOUT_MS,
    signal: options.signal || null
  });

  if (result.aborted) {
    return { success: false, aborted: true, message: '请求已取消' };
  }

  if (!result.ok) {
    return { success: false, message: result.message || '网络请求失败' };
  }

  let jsonData;
  try {
    jsonData = JSON.parse(result.buffer.toString('utf8').replace(/^\uFEFF/, ''));
  } catch (error) {
    return { success: false, code: 'INVALID_JSON', message: (error && error.message) || '解析 JSON 失败' };
  }

  if (!isLottieJson(jsonData)) {
    return { success: false, code: 'NOT_LOTTIE', message: '不是有效的 Lottie 动画文件' };
  }

  const finalUrl = result.finalUrl || checked.url;
  const embedded = await embedRemoteImageAssets(jsonData, finalUrl, options);
  if (embedded.aborted) {
    return { success: false, aborted: true, message: '请求已取消' };
  }
  stripLottieExpressions(embedded.data);

  let fileName = 'animation.json';
  try {
    fileName = new URL(finalUrl).pathname.split('/').pop() || 'animation.json';
  } catch (e) {}

  return {
    success: true,
    data: embedded.data,
    fileName,
    fileUrl: finalUrl,
    missingAssets: embedded.missing
  };
}

module.exports = {
  MAX_REDIRECTS,
  REQUEST_TIMEOUT_MS,
  EMBED_TOTAL_TIMEOUT_MS,
  isLottieJson,
  needsExternalImage,
  embedLocalImageAssets,
  embedRemoteImageAssets,
  loadLottieFile,
  loadLottieFromUrl
};
