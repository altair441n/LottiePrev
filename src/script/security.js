const fs = require('fs');
const path = require('path');

const MAX_LOCAL_JSON_BYTES = 20 * 1024 * 1024;
const MAX_REMOTE_JSON_BYTES = 15 * 1024 * 1024;
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_EMBEDDED_BYTES = 30 * 1024 * 1024;
const MAX_REMOTE_ASSETS = 60;
const MAX_URL_LENGTH = 4096;

const ALLOWED_IMAGE_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp', '.svg']);
const ALLOWED_IMAGE_MIMES = new Set([
  'image/png',
  'image/jpeg',
  'image/gif',
  'image/webp',
  'image/svg+xml'
]);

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
      return null;
  }
}

function resolveSafeImageMime(contentTypeHeader, ext) {
  const fallback = mimeFromExt(ext);
  const raw = typeof contentTypeHeader === 'string' ? contentTypeHeader.trim() : '';
  if (!raw) return fallback;
  const base = raw.split(';')[0].trim().toLowerCase();
  if (ALLOWED_IMAGE_MIMES.has(base)) return base;
  if (base === 'application/octet-stream') return fallback;
  return null;
}

function hasTraversalSegment(rawPath) {
  return String(rawPath).split(/[\\/]/).includes('..');
}

function isAbsoluteLocalPath(rawPath) {
  const value = String(rawPath || '').trim();
  if (!value) return false;
  return (
    path.isAbsolute(value) ||
    /^[A-Za-z]:[\\/]/.test(value) ||
    /^\\\\[^\\]+\\[^\\]+/.test(value)
  );
}

function isRootPath(targetPath) {
  const value = String(targetPath || '').trim();
  if (!value) return true;
  if (/^\/+$/.test(value)) return true;
  if (/^[A-Za-z]:[\\/]*$/.test(value)) return true;
  if (/^\\\\[^\\]+\\[^\\]+[\\/]*$/.test(value)) return true;
  const resolved = path.resolve(value);
  return path.parse(resolved).root === resolved;
}

function comparablePath(targetPath) {
  const resolved = path.resolve(targetPath);
  return process.platform === 'win32' ? resolved.toLowerCase() : resolved;
}

function isInsideDir(targetPath, baseDir) {
  if (!targetPath || !baseDir) return false;
  const target = comparablePath(targetPath);
  const base = comparablePath(baseDir);
  const rel = path.relative(base, target);
  return Boolean(rel) && !rel.startsWith('..') && !path.isAbsolute(rel);
}

function getPluginTempDir() {
  try {
    if (typeof utools !== 'undefined' && typeof utools.getPluginTempPath === 'function') {
      const dir = String(utools.getPluginTempPath() || '').trim();
      if (dir) return path.resolve(dir);
    }
  } catch (e) {}
  return null;
}

function isInPluginTempDir(targetPath) {
  const pluginTemp = getPluginTempDir();
  if (!pluginTemp) return false;
  return isInsideDir(targetPath, pluginTemp);
}

/**
 * 校验并规范化本地 Lottie JSON 绝对路径：
 * 拒绝空路径、含 NUL、相对路径、含 .. 段、根目录及非 .json 后缀。
 */
function normalizeLocalJsonPath(rawPath) {
  if (typeof rawPath !== 'string') {
    return { ok: false, message: '文件路径无效' };
  }
  const trimmed = rawPath.trim();
  if (!trimmed || trimmed.includes('\0')) {
    return { ok: false, message: '文件路径无效' };
  }
  if (!isAbsoluteLocalPath(trimmed)) {
    return { ok: false, message: '仅支持绝对路径' };
  }
  if (hasTraversalSegment(trimmed)) {
    return { ok: false, message: '文件路径包含非法相对段' };
  }
  if (isRootPath(trimmed)) {
    return { ok: false, message: '不允许访问根目录' };
  }
  const resolved = path.resolve(trimmed);
  if (isRootPath(resolved)) {
    return { ok: false, message: '不允许访问根目录' };
  }
  if (path.extname(resolved).toLowerCase() !== '.json') {
    return { ok: false, message: '仅支持 .json 文件' };
  }
  return { ok: true, path: resolved };
}

function createPathAuthorizer() {
  const allowed = new Set();

  return {
    authorize(rawPath) {
      const checked = normalizeLocalJsonPath(rawPath);
      if (!checked.ok) return null;
      allowed.add(comparablePath(checked.path));
      return checked.path;
    },
    isAuthorized(rawPath, options = {}) {
      const checked = normalizeLocalJsonPath(rawPath);
      if (!checked.ok) return false;
      if (allowed.has(comparablePath(checked.path))) return true;
      if (options.allowPluginTempDir !== false && isInPluginTempDir(checked.path)) {
        return true;
      }
      return false;
    },
    revoke(rawPath) {
      const checked = normalizeLocalJsonPath(rawPath);
      if (checked.ok) allowed.delete(comparablePath(checked.path));
    },
    clear() {
      allowed.clear();
    }
  };
}

function hasSchemePrefix(value) {
  return /^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(String(value || '').trim());
}

/**
 * 解析并约束本地 Lottie 外部图片路径，确保位于 JSON 所在目录内部且不通过符号链接逃逸。
 */
function resolveContainedAssetPath(baseDir, assetU, assetP) {
  const u = typeof assetU === 'string' ? assetU : '';
  const p = typeof assetP === 'string' ? assetP : '';
  const displayPath = `${u}${p}`.replace(/\\/g, '/');

  if (!p || u.includes('\0') || p.includes('\0')) {
    return { ok: false, displayPath, reason: 'invalid' };
  }
  if (
    hasSchemePrefix(u) ||
    hasSchemePrefix(p) ||
    isAbsoluteLocalPath(u) ||
    isAbsoluteLocalPath(p) ||
    /^[\\/]/.test(u) ||
    /^[\\/]/.test(p) ||
    hasTraversalSegment(u) ||
    hasTraversalSegment(p)
  ) {
    return { ok: false, displayPath, reason: 'traversal' };
  }

  const resolvedBase = path.resolve(baseDir);
  const rel = path.join(u, p);
  const candidate = path.resolve(resolvedBase, rel);
  if (!isInsideDir(candidate, resolvedBase)) {
    return { ok: false, displayPath, reason: 'traversal' };
  }

  const ext = path.extname(candidate).toLowerCase();
  if (!ALLOWED_IMAGE_EXTS.has(ext)) {
    return { ok: false, displayPath, reason: 'ext' };
  }

  let realBase;
  let realCandidate;
  try {
    realBase = fs.realpathSync(resolvedBase);
    realCandidate = fs.realpathSync(candidate);
  } catch (e) {
    return { ok: false, displayPath, reason: 'missing' };
  }

  if (!isInsideDir(realCandidate, realBase)) {
    return { ok: false, displayPath, reason: 'symlink_escape' };
  }

  let stat;
  try {
    stat = fs.statSync(realCandidate);
  } catch (e) {
    return { ok: false, displayPath, reason: 'missing' };
  }
  if (!stat.isFile()) {
    return { ok: false, displayPath, reason: 'not_file' };
  }

  return {
    ok: true,
    fullPath: realCandidate,
    displayPath: rel.replace(/\\/g, '/'),
    ext,
    size: stat.size
  };
}

function validateHttpUrl(rawUrl) {
  if (typeof rawUrl !== 'string') {
    return { ok: false, message: 'URL 无效' };
  }
  const trimmed = rawUrl.trim();
  if (!trimmed || trimmed.length > MAX_URL_LENGTH || /[\r\n\0]/.test(trimmed)) {
    return { ok: false, message: 'URL 无效' };
  }

  let parsed;
  try {
    parsed = new URL(trimmed);
  } catch (e) {
    return { ok: false, message: '无效的 URL 格式' };
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    return { ok: false, message: '仅支持 http 或 https 链接' };
  }
  if (!parsed.hostname) {
    return { ok: false, message: 'URL 缺少有效主机名' };
  }

  return { ok: true, url: parsed.href, parsed };
}

function isUnsafeAssetScheme(value) {
  const s = String(value || '').trim();
  if (!hasSchemePrefix(s)) return false;
  if (/^https?:\/\//i.test(s)) return false;
  if (/^data:image\/(png|jpeg|jpg|gif|webp|svg\+xml);/i.test(s)) return false;
  return true;
}

/**
 * 递归剥离 Lottie 动画属性中的字符串表达式字段（仅匹配同时含 k 与字符串 x 的属性对象），
 * 避免 lottie-web ExpressionManager 触发 eval / Function。
 */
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

module.exports = {
  MAX_LOCAL_JSON_BYTES,
  MAX_REMOTE_JSON_BYTES,
  MAX_IMAGE_BYTES,
  MAX_TOTAL_EMBEDDED_BYTES,
  MAX_REMOTE_ASSETS,
  MAX_URL_LENGTH,
  ALLOWED_IMAGE_EXTS,
  ALLOWED_IMAGE_MIMES,
  mimeFromExt,
  resolveSafeImageMime,
  isAbsoluteLocalPath,
  isRootPath,
  comparablePath,
  isInsideDir,
  getPluginTempDir,
  isInPluginTempDir,
  normalizeLocalJsonPath,
  createPathAuthorizer,
  resolveContainedAssetPath,
  validateHttpUrl,
  isUnsafeAssetScheme,
  stripLottieExpressions
};
