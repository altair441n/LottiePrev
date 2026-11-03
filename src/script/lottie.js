const fs = require('fs');
const path = require('path');
const https = require('https');
const http = require('http');

const MAX_REDIRECTS = 5;
const REQUEST_TIMEOUT_MS = 15000;

function createFinish(resolve) {
  let settled = false;
  return (result) => {
    if (settled) return;
    settled = true;
    resolve(result);
  };
}

function armRequest(req, finish, fallbackMessage) {
  req.setTimeout(REQUEST_TIMEOUT_MS, () => {
    req.destroy();
    finish({ ok: false, message: 'timeout' });
  });
  req.on('error', (error) => {
    finish({ ok: false, message: (error && error.message) || fallbackMessage });
  });
}

let currentLottieData = null;
let currentFilePath = null;
let currentFileUrl = null;
let missingAssets = [];

function isLottieJson(jsonData) {
  return !!(jsonData && jsonData.v && Array.isArray(jsonData.layers));
}

function mimeFromExt(ext) {
  switch (String(ext || '').toLowerCase()) {
    case '.png':
      return 'image/png';
    case '.jpg':
    case '.jpeg':
      return 'image/jpeg';
    case '.gif':
      return 'image/gif';
    case '.webp':
      return 'image/webp';
    case '.svg':
      return 'image/svg+xml';
    default:
      return 'application/octet-stream';
  }
}

function needsExternalImage(asset) {
  if (!asset || asset.layers || !asset.p) return false;
  if (asset.e === 1) return false;
  if (String(asset.p).startsWith('data:')) return false;
  if (/^https?:\/\//i.test(asset.p)) return false;
  return true;
}

function cloneAnimationData(jsonData) {
  return JSON.parse(JSON.stringify(jsonData));
}

/**
 * 同目录 images/ 等外部图读入后写成 data URL 嵌进 JSON（lottie-web 在插件页无法直接读本地相对路径）
 */
function embedLocalImageAssets(jsonData, jsonFilePath) {
  const baseDir = path.dirname(jsonFilePath);
  const data = cloneAnimationData(jsonData);
  const missing = [];

  if (!Array.isArray(data.assets)) {
    return { data, missing };
  }

  for (const asset of data.assets) {
    if (!needsExternalImage(asset)) continue;

    const rel = path.join(asset.u || '', asset.p);
    const fullPath = path.resolve(baseDir, rel);

    if (!fs.existsSync(fullPath)) {
      missing.push(rel.replace(/\\/g, '/'));
      continue;
    }

    try {
      const buf = fs.readFileSync(fullPath);
      const mime = mimeFromExt(path.extname(fullPath));
      asset.p = `data:${mime};base64,${buf.toString('base64')}`;
      asset.u = '';
      asset.e = 1;
    } catch (error) {
      missing.push(rel.replace(/\\/g, '/'));
    }
  }

  return { data, missing };
}

function fetchBinary(url) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      resolve({ ok: false, message: '图片 URL 无效' });
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const finish = createFinish(resolve);
    const req = client.get(url, (response) => {
      const status = response.statusCode || 0;
      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.resume();
        if (!location) {
          finish({ ok: false, message: `图片获取失败，状态码: ${status}` });
          return;
        }
        try {
          finish({ ok: false, redirect: new URL(location, url).href });
        } catch (e) {
          finish({ ok: false, message: '图片重定向地址无效' });
        }
        return;
      }

      if (status < 200 || status >= 300) {
        response.resume();
        finish({ ok: false, message: `图片获取失败，状态码: ${status}` });
        return;
      }

      const chunks = [];
      response.on('data', (chunk) => chunks.push(chunk));
      response.on('end', () => {
        finish({
          ok: true,
          buffer: Buffer.concat(chunks),
          contentType: response.headers['content-type']
        });
      });
      response.on('error', (error) => {
        finish({ ok: false, message: error.message || '图片网络请求失败' });
      });
    });

    armRequest(req, finish, '图片网络请求失败');
  });
}

async function fetchBinaryFollow(url) {
  let current = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const result = await fetchBinary(current);
    if (result.redirect) {
      if (i === MAX_REDIRECTS) return { ok: false, message: '图片重定向过多' };
      current = result.redirect;
      continue;
    }
    return result;
  }
  return { ok: false, message: '图片重定向过多' };
}

/**
 * 网络 JSON：按 JSON URL 解析相对路径，拉取外部图并嵌入
 */
async function embedRemoteImageAssets(jsonData, jsonUrl) {
  const data = cloneAnimationData(jsonData);
  const missing = [];
  if (!Array.isArray(data.assets)) {
    return { data, missing };
  }

  for (const asset of data.assets) {
    if (!needsExternalImage(asset)) continue;

    const rel = `${asset.u || ''}${asset.p}`.replace(/\\/g, '/');
    let imageUrl;
    try {
      imageUrl = new URL(rel, jsonUrl).href;
    } catch (e) {
      missing.push(rel);
      continue;
    }

    const result = await fetchBinaryFollow(imageUrl);
    if (!result.ok) {
      missing.push(rel);
      continue;
    }

    const ext = path.extname(rel.split('?')[0]);
    const mime = (result.contentType && result.contentType.split(';')[0]) || mimeFromExt(ext);
    asset.p = `data:${mime};base64,${result.buffer.toString('base64')}`;
    asset.u = '';
    asset.e = 1;
  }

  return { data, missing };
}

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
      return { success: false, message: '无效的 JSON 文件' };
    }

    if (!isLottieJson(jsonData)) {
      return { success: false, message: '不是有效的 Lottie 动画文件' };
    }

    const embedded = embedLocalImageAssets(jsonData, filePath);
    currentLottieData = embedded.data;
    currentFilePath = filePath;
    currentFileUrl = null;
    missingAssets = embedded.missing;

    return {
      success: true,
      data: embedded.data,
      fileName: path.basename(filePath),
      filePath,
      missingAssets: embedded.missing
    };
  } catch (error) {
    console.error('加载 Lottie 文件失败:', error);
    return { success: false, message: error.message || '加载失败' };
  }
}

function requestOnce(url) {
  return new Promise((resolve) => {
    let parsed;
    try {
      parsed = new URL(url);
    } catch (e) {
      resolve({ ok: false, message: 'URL 无效' });
      return;
    }

    const client = parsed.protocol === 'https:' ? https : http;
    const finish = createFinish(resolve);
    const req = client.get(url, (response) => {
      const status = response.statusCode || 0;

      if ([301, 302, 303, 307, 308].includes(status)) {
        const location = response.headers.location;
        response.resume();
        if (!location) {
          finish({ ok: false, message: `获取失败，状态码: ${status}` });
          return;
        }
        try {
          finish({ ok: false, redirect: new URL(location, url).href });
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

      let data = '';
      response.setEncoding('utf8');
      response.on('data', (chunk) => {
        data += chunk;
      });
      response.on('end', () => {
        finish({ ok: true, data });
      });
      response.on('error', (error) => {
        finish({ ok: false, message: error.message || '网络请求失败' });
      });
    });

    armRequest(req, finish, '网络请求失败');
  });
}

async function loadLottieFromUrl(url) {
  if (!url) return { success: false, message: 'URL 无效' };

  let current = url;
  for (let i = 0; i <= MAX_REDIRECTS; i++) {
    const result = await requestOnce(current);
    if (result.redirect) {
      if (i === MAX_REDIRECTS) {
        return { success: false, message: '重定向过多' };
      }
      current = result.redirect;
      continue;
    }
    if (!result.ok) {
      return { success: false, message: result.message || '网络请求失败' };
    }

    try {
      const jsonData = JSON.parse(result.data);
      if (!isLottieJson(jsonData)) {
        return { success: false, message: '不是有效的 Lottie 动画文件' };
      }

      const embedded = await embedRemoteImageAssets(jsonData, current);
      currentLottieData = embedded.data;
      currentFilePath = null;
      currentFileUrl = current;
      missingAssets = embedded.missing;

      const fileName = current.split('/').pop().split('?')[0] || 'animation.json';

      return {
        success: true,
        data: embedded.data,
        fileName,
        fileUrl: current,
        missingAssets: embedded.missing
      };
    } catch (error) {
      return { success: false, message: error.message || '解析 JSON 失败' };
    }
  }

  return { success: false, message: '重定向过多' };
}

function getLottieInfo() {
  if (!currentLottieData) {
    return { success: false, message: '没有加载 Lottie 文件' };
  }

  const totalFrames = currentLottieData.op - currentLottieData.ip;
  const frameRate = currentLottieData.fr || 0;
  const durationSec = frameRate > 0 ? totalFrames / frameRate : 0;

  const info = {
    version: currentLottieData.v,
    frameRate,
    width: currentLottieData.w,
    height: currentLottieData.h,
    totalFrames,
    durationSec,
    startFrame: currentLottieData.ip,
    endFrame: currentLottieData.op,
    layers: currentLottieData.layers.length,
    assets: currentLottieData.assets ? currentLottieData.assets.length : 0,
    missingAssets: missingAssets.slice(),
    fileName: currentFilePath
      ? path.basename(currentFilePath)
      : currentFileUrl
        ? currentFileUrl.split('/').pop().split('?')[0] || 'animation.json'
        : null,
    filePath: currentFilePath,
    fileUrl: currentFileUrl
  };

  return { success: true, info };
}

module.exports = {
  loadLottieFile,
  loadLottieFromUrl,
  getLottieInfo
};
