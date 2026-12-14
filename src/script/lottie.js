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
  resolveAndValidatePublicHost,
  isUnsafeAssetScheme,
  stripLottieExpressions
} = require('./security.js');

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15000;
const EMBED_TOTAL_TIMEOUT_MS = 30000;
const USER_AGENT = 'LottiePrev';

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

function sanitizeDirectAsset(asset, missing, options = {}) {
  if (!asset || typeof asset !== 'object' || asset.layers) return;
  const u = typeof asset.u === 'string' ? asset.u : '';
  const p = typeof asset.p === 'string' ? asset.p : '';
  let unsafe = isUnsafeAssetScheme(u) || isUnsafeAssetScheme(p);
  if (!unsafe && (/^https?:\/\//i.test(u.trim()) || /^https?:\/\//i.test(p.trim()))) {
    const target = /^https?:\/\//i.test(p.trim()) ? p.trim() : `${u.trim()}${p.trim()}`;
    if (!validateHttpUrl(target, options).ok) {
      unsafe = true;
    }
  }
  if (unsafe) {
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
      sanitizeDirectAsset(asset, missing, options);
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

function getBrowserFetch(options) {
  if (options && typeof options.fetchImpl === 'function') {
    return options.fetchImpl;
  }
  if (typeof window !== 'undefined' && typeof window.fetch === 'function') {
    return window.fetch.bind(window);
  }
  return null;
}

function isBypassedByNoProxy(hostname) {
  const raw = process.env.NO_PROXY || process.env.no_proxy || '';
  if (!raw) return false;
  const host = String(hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
  if (!host) return false;

  const entries = raw.split(',').map((item) => item.trim().toLowerCase()).filter(Boolean);
  for (const entry of entries) {
    if (entry === '*') return true;
    const rule = entry.replace(/:\d+$/, '').replace(/^\*/, '');
    if (!rule) continue;
    if (rule.startsWith('.')) {
      if (host.endsWith(rule) || host === rule.slice(1)) return true;
    } else if (host === rule || host.endsWith(`.${rule}`)) {
      return true;
    }
  }
  return false;
}

function getEnvProxyForUrl(parsedUrl) {
  if (!parsedUrl || isBypassedByNoProxy(parsedUrl.hostname)) return null;
  const raw = parsedUrl.protocol === 'https:'
    ? (process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy)
    : (process.env.HTTP_PROXY || process.env.http_proxy);
  if (!raw) return null;
  try {
    const proxy = new URL(raw.trim());
    if (proxy.protocol !== 'http:' && proxy.protocol !== 'https:') return null;
    if (!proxy.hostname) return null;
    return proxy;
  } catch (e) {
    return null;
  }
}

function proxyAuthHeader(proxyUrl) {
  if (!proxyUrl || (!proxyUrl.username && !proxyUrl.password)) return null;
  const user = decodeURIComponent(proxyUrl.username || '');
  const pass = decodeURIComponent(proxyUrl.password || '');
  return `Basic ${Buffer.from(`${user}:${pass}`).toString('base64')}`;
}

/**
 * 优先走浏览器 fetch 以自动继承 macOS / Windows 系统代理与 uTools 代理；
 * 仅在遇到 CORS 或网络层拒绝时标记 retryWithNode 交由 Node 兜底。
 */
async function requestBufferViaFetch(url, options = {}) {
  const fetchImpl = getBrowserFetch(options);
  if (!fetchImpl) return null;

  const maxBytes = options.maxBytes || MAX_REMOTE_JSON_BYTES;
  const timeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;
  const externalSignal = options.signal || null;

  if (externalSignal && externalSignal.aborted) {
    return { ok: false, aborted: true, message: '请求已取消' };
  }

  const checked = validateHttpUrl(url, options);
  if (!checked.ok) {
    return { ok: false, code: checked.code, message: checked.message };
  }

  const hostCheck = await resolveAndValidatePublicHost(checked.parsed.hostname, options);
  if (!hostCheck.ok && hostCheck.code === 'BLOCKED_HOST') {
    return { ok: false, code: 'BLOCKED_HOST', message: hostCheck.message };
  }

  const localController = new AbortController();
  let timedOut = false;

  const onExternalAbort = () => localController.abort();
  if (externalSignal) {
    externalSignal.addEventListener('abort', onExternalAbort, { once: true });
  }

  const timer = setTimeout(() => {
    timedOut = true;
    localController.abort();
  }, timeoutMs);

  try {
    const response = await fetchImpl(checked.url, {
      method: 'GET',
      credentials: 'omit',
      redirect: 'manual',
      signal: localController.signal
    });

    const status = response.status || 0;
    if (response.type === 'opaqueredirect' || [301, 302, 303, 307, 308].includes(status)) {
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      const location = response.headers && typeof response.headers.get === 'function'
        ? response.headers.get('location')
        : null;
      if (location) {
        try {
          const nextUrl = new URL(location, checked.url).href;
          const nextChecked = validateHttpUrl(nextUrl, options);
          if (!nextChecked.ok) {
            return {
              ok: false,
              code: nextChecked.code,
              message: nextChecked.code === 'BLOCKED_HOST' ? nextChecked.message : '重定向地址协议不受支持'
            };
          }
        } catch (e) {
          return { ok: false, message: '重定向地址无效' };
        }
      }
      return { ok: false, retryWithNode: true, message: '重定向由安全客户端处理' };
    }

    const finalUrl = response.url || checked.url;
    const checkedFinal = validateHttpUrl(finalUrl, options);
    if (!checkedFinal.ok) {
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      return {
        ok: false,
        code: checkedFinal.code,
        message: checkedFinal.code === 'BLOCKED_HOST' ? checkedFinal.message : '重定向地址协议不受支持'
      };
    }

    if (status < 200 || status >= 300) {
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      return { ok: false, message: `获取失败，状态码: ${status}` };
    }

    const contentLengthHeader = response.headers && typeof response.headers.get === 'function'
      ? response.headers.get('content-length')
      : null;
    const contentLength = Number(contentLengthHeader);
    if (Number.isFinite(contentLength) && contentLength > maxBytes) {
      if (response.body && typeof response.body.cancel === 'function') {
        response.body.cancel().catch(() => {});
      }
      return { ok: false, message: '文件体积超出限制' };
    }

    const contentType = response.headers && typeof response.headers.get === 'function'
      ? (response.headers.get('content-type') || '')
      : '';

    if (response.body && typeof response.body.getReader === 'function') {
      const reader = response.body.getReader();
      const chunks = [];
      let totalBytes = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;
        const buf = Buffer.from(value.buffer, value.byteOffset, value.byteLength);
        totalBytes += buf.length;
        if (totalBytes > maxBytes) {
          reader.cancel().catch(() => {});
          return { ok: false, message: '文件体积超出限制' };
        }
        chunks.push(buf);
      }

      return {
        ok: true,
        buffer: Buffer.concat(chunks, totalBytes),
        contentType,
        finalUrl: checkedFinal.url
      };
    }

    const arrayBuffer = await response.arrayBuffer();
    if (arrayBuffer.byteLength > maxBytes) {
      return { ok: false, message: '文件体积超出限制' };
    }
    return {
      ok: true,
      buffer: Buffer.from(arrayBuffer),
      contentType,
      finalUrl: checkedFinal.url
    };
  } catch (error) {
    if (externalSignal && externalSignal.aborted) {
      return { ok: false, aborted: true, message: '请求已取消' };
    }
    if (timedOut) {
      return { ok: false, message: 'timeout' };
    }
    return {
      ok: false,
      retryWithNode: true,
      message: (error && error.message) || '网络请求失败'
    };
  } finally {
    clearTimeout(timer);
    if (externalSignal) {
      externalSignal.removeEventListener('abort', onExternalAbort);
    }
  }
}

function handleNodeResponse(response, currentUrl, maxBytes, req, finish, options = {}) {
  const status = response.statusCode || 0;

  if ([301, 302, 303, 307, 308].includes(status)) {
    const location = response.headers.location;
    response.resume();
    if (!location) {
      finish({ ok: false, message: `获取失败，状态码: ${status}` });
      return;
    }
    try {
      const nextUrl = new URL(location, currentUrl).href;
      const nextChecked = validateHttpUrl(nextUrl, options);
      if (!nextChecked.ok) {
        finish({
          ok: false,
          code: nextChecked.code,
          message: nextChecked.code === 'BLOCKED_HOST' ? nextChecked.message : '重定向地址协议不受支持'
        });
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
    if (req) req.destroy();
    finish({ ok: false, message: '文件体积超出限制' });
    return;
  }

  const chunks = [];
  let totalBytes = 0;

  response.on('data', (chunk) => {
    totalBytes += chunk.length;
    if (totalBytes > maxBytes) {
      response.destroy();
      if (req) req.destroy();
      finish({ ok: false, message: '文件体积超出限制' });
      return;
    }
    chunks.push(chunk);
  });

  response.on('end', () => {
    finish({
      ok: true,
      buffer: Buffer.concat(chunks, totalBytes),
      contentType: response.headers['content-type'] || ''
    });
  });

  response.on('error', (error) => {
    finish({ ok: false, message: (error && error.message) || '网络请求失败' });
  });
}

function createPinnedLookup(address, family) {
  return (hostname, opts, cb) => {
    let callback = cb;
    let lookupOpts = opts;
    if (typeof opts === 'function') {
      callback = opts;
      lookupOpts = {};
    }
    if (lookupOpts && lookupOpts.all) {
      callback(null, [{ address, family }]);
    } else {
      callback(null, address, family);
    }
  };
}

async function requestBufferOnceNode(url, options = {}) {
  const maxBytes = options.maxBytes || MAX_REMOTE_JSON_BYTES;
  const timeoutMs = options.timeoutMs || REQUEST_TIMEOUT_MS;
  const signal = options.signal || null;

  if (signal && signal.aborted) {
    return { ok: false, aborted: true, message: '请求已取消' };
  }

  const checked = validateHttpUrl(url, options);
  if (!checked.ok) {
    return { ok: false, code: checked.code, message: checked.message };
  }

  const parsed = checked.parsed;
  const proxy = getEnvProxyForUrl(parsed);
  const hostCheck = await resolveAndValidatePublicHost(parsed.hostname, options);
  if (signal && signal.aborted) {
    return { ok: false, aborted: true, message: '请求已取消' };
  }
  if (!hostCheck.ok) {
    if (hostCheck.code === 'BLOCKED_HOST' || !proxy) {
      return { ok: false, code: hostCheck.code, message: hostCheck.message };
    }
  }

  return new Promise((resolve) => {
    if (signal && signal.aborted) {
      resolve({ ok: false, aborted: true, message: '请求已取消' });
      return;
    }

    let settled = false;
    let activeReq = null;
    let proxyReq = null;
    let tunnelSocket = null;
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

    const destroyAll = () => {
      if (activeReq) activeReq.destroy();
      if (proxyReq) proxyReq.destroy();
      if (tunnelSocket) tunnelSocket.destroy();
    };

    const finish = (result) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve(result);
    };

    const onAbort = () => {
      destroyAll();
      finish({ ok: false, aborted: true, message: '请求已取消' });
    };

    if (signal) {
      signal.addEventListener('abort', onAbort, { once: true });
    }

    hardTimer = setTimeout(() => {
      destroyAll();
      finish({ ok: false, message: 'timeout' });
    }, timeoutMs);

    const baseHeaders = { 'User-Agent': USER_AGENT };

    if (proxy && parsed.protocol === 'https:') {
      const targetPort = Number(parsed.port) || 443;
      const targetAuthority = `${parsed.hostname}:${targetPort}`;
      const connectHeaders = {
        Host: targetAuthority,
        'Proxy-Connection': 'Keep-Alive'
      };
      const auth = proxyAuthHeader(proxy);
      if (auth) connectHeaders['Proxy-Authorization'] = auth;

      const proxyClient = proxy.protocol === 'https:' ? https : http;
      proxyReq = proxyClient.request({
        host: proxy.hostname,
        port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
        method: 'CONNECT',
        path: targetAuthority,
        headers: connectHeaders
      });

      proxyReq.on('connect', (proxyRes, socket) => {
        if (settled) {
          socket.destroy();
          return;
        }
        if (proxyRes.statusCode !== 200) {
          socket.destroy();
          finish({ ok: false, message: `代理连接失败，状态码: ${proxyRes.statusCode || 0}` });
          return;
        }
        tunnelSocket = socket;

        activeReq = https.get(
          {
            hostname: parsed.hostname,
            port: targetPort,
            servername: parsed.hostname,
            path: `${parsed.pathname}${parsed.search}`,
            headers: { ...baseHeaders, Connection: 'close' },
            socket,
            agent: false
          },
          (response) => handleNodeResponse(response, checked.url, maxBytes, activeReq, finish, options)
        );

        activeReq.setTimeout(timeoutMs, () => {
          destroyAll();
          finish({ ok: false, message: 'timeout' });
        });
        activeReq.on('error', (error) => {
          finish({ ok: false, message: (error && error.message) || '网络请求失败' });
        });
      });

      proxyReq.setTimeout(timeoutMs, () => {
        destroyAll();
        finish({ ok: false, message: 'timeout' });
      });
      proxyReq.on('error', (error) => {
        finish({ ok: false, message: (error && error.message) || '代理连接失败' });
      });
      proxyReq.end();
      return;
    }

    if (proxy && parsed.protocol === 'http:') {
      const headers = { ...baseHeaders, Host: parsed.host };
      const auth = proxyAuthHeader(proxy);
      if (auth) headers['Proxy-Authorization'] = auth;

      const proxyClient = proxy.protocol === 'https:' ? https : http;
      activeReq = proxyClient.get(
        {
          host: proxy.hostname,
          port: Number(proxy.port) || (proxy.protocol === 'https:' ? 443 : 80),
          path: checked.url,
          headers
        },
        (response) => handleNodeResponse(response, checked.url, maxBytes, activeReq, finish, options)
      );
    } else {
      const client = parsed.protocol === 'https:' ? https : http;
      const reqOptions = { headers: baseHeaders };
      if (hostCheck.ok && hostCheck.address && hostCheck.family) {
        reqOptions.lookup = createPinnedLookup(hostCheck.address, hostCheck.family);
      }
      activeReq = client.get(
        checked.url,
        reqOptions,
        (response) => handleNodeResponse(response, checked.url, maxBytes, activeReq, finish, options)
      );
    }

    activeReq.setTimeout(timeoutMs, () => {
      destroyAll();
      finish({ ok: false, message: 'timeout' });
    });

    activeReq.on('error', (error) => {
      finish({ ok: false, message: (error && error.message) || '网络请求失败' });
    });
  });
}

async function requestBufferFollow(url, options = {}) {
  const fetchResult = await requestBufferViaFetch(url, options);
  if (fetchResult && !fetchResult.retryWithNode) {
    return fetchResult;
  }

  const maxRedirects = options.maxRedirects != null ? options.maxRedirects : MAX_REDIRECTS;
  let current = url;

  for (let i = 0; i <= maxRedirects; i++) {
    const result = await requestBufferOnceNode(current, options);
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
      sanitizeDirectAsset(asset, missing, options);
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

    const checkedImageUrl = validateHttpUrl(imageUrl, options);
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
      signal,
      fetchImpl: options.fetchImpl,
      lookupImpl: options.lookupImpl,
      allowPrivateNetwork: options.allowPrivateNetwork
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
  const checked = validateHttpUrl(url, options);
  if (!checked.ok) {
    return { success: false, code: checked.code || 'INVALID_URL', message: checked.message };
  }

  const maxJsonBytes = options.maxJsonBytes || MAX_REMOTE_JSON_BYTES;
  const result = await requestBufferFollow(checked.url, {
    maxBytes: maxJsonBytes,
    timeoutMs: options.timeoutMs || REQUEST_TIMEOUT_MS,
    signal: options.signal || null,
    fetchImpl: options.fetchImpl,
    lookupImpl: options.lookupImpl,
    allowPrivateNetwork: options.allowPrivateNetwork
  });

  if (result.aborted) {
    return { success: false, aborted: true, message: '请求已取消' };
  }

  if (!result.ok) {
    return { success: false, code: result.code, message: result.message || '网络请求失败' };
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
  isBypassedByNoProxy,
  embedLocalImageAssets,
  embedRemoteImageAssets,
  loadLottieFile,
  loadLottieFromUrl
};
