const fs = require('fs');
const path = require('path');
const net = require('node:net');
const dns = require('node:dns');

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
    isAuthorized(rawPath) {
      const checked = normalizeLocalJsonPath(rawPath);
      if (!checked.ok) return false;
      return allowed.has(comparablePath(checked.path));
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

function stripHostBrackets(hostname) {
  return String(hostname || '').trim().replace(/^\[|\]$/g, '');
}

function isPrivateOrReservedIpv4(ip) {
  const parts = String(ip || '').split('.');
  if (parts.length !== 4) return true;
  const nums = parts.map((part) => Number(part));
  if (nums.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) return true;

  const [a, b, c] = nums;
  if (a === 0) return true; // 0.0.0.0/8
  if (a === 10) return true; // 10.0.0.0/8
  if (a === 100 && b >= 64 && b <= 127) return true; // 100.64.0.0/10 (CGNAT)
  if (a === 127) return true; // 127.0.0.0/8 (loopback)
  if (a === 169 && b === 254) return true; // 169.254.0.0/16 (link-local / metadata)
  if (a === 172 && b >= 16 && b <= 31) return true; // 172.16.0.0/12
  if (a === 192 && b === 0 && c === 0) return true; // 192.0.0.0/24
  if (a === 192 && b === 0 && c === 2) return true; // 192.0.2.0/24
  if (a === 192 && b === 168) return true; // 192.168.0.0/16
  if (a === 198 && b === 51 && c === 100) return true; // 198.51.100.0/24
  if (a === 203 && b === 0 && c === 113) return true; // 203.0.113.0/24
  if (a >= 224) return true; // 224.0.0.0/4 multicast & 240.0.0.0/4 reserved
  return false;
}

function parseIpv6Hextets(rawIp) {
  const withoutZone = stripHostBrackets(rawIp).split('%')[0].toLowerCase();
  if (!withoutZone) return null;

  let normalized = withoutZone;
  const lastColon = normalized.lastIndexOf(':');
  if (lastColon !== -1 && normalized.slice(lastColon + 1).includes('.')) {
    const ipv4Tail = normalized.slice(lastColon + 1);
    if (net.isIP(ipv4Tail) !== 4) return null;
    const octets = ipv4Tail.split('.').map(Number);
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    normalized = `${normalized.slice(0, lastColon)}:${hi}:${lo}`;
  }

  const halves = normalized.split('::');
  if (halves.length > 2) return null;

  const left = halves[0] ? halves[0].split(':') : [];
  const right = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const totalProvided = left.length + right.length;
  if (halves.length === 1 && totalProvided !== 8) return null;
  if (halves.length === 2 && totalProvided >= 8) return null;

  const zeros = halves.length === 2 ? new Array(8 - totalProvided).fill('0') : [];
  const parts = [...left, ...zeros, ...right];
  if (parts.length !== 8) return null;

  const hextets = [];
  for (const part of parts) {
    if (!/^[0-9a-f]{1,4}$/.test(part)) return null;
    hextets.push(parseInt(part, 16));
  }
  return hextets;
}

function ipv4FromHextets(hi, lo) {
  return `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
}

function isPrivateOrReservedIpv6(ip) {
  const h = parseIpv6Hextets(ip);
  if (!h) return true;

  const isAllZero = h.every((v) => v === 0);
  if (isAllZero) return true; // ::
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0 && h[6] === 0 && h[7] === 1) {
    return true; // ::1 loopback
  }
  // ::ffff:0:0/96 IPv4-mapped
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0xffff) {
    return isPrivateOrReservedIpv4(ipv4FromHextets(h[6], h[7]));
  }
  // ::ffff:0:0:0/96 IPv4-translated
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0xffff && h[5] === 0) {
    return isPrivateOrReservedIpv4(ipv4FromHextets(h[6], h[7]));
  }
  // ::/96 deprecated IPv4-compatible
  if (h[0] === 0 && h[1] === 0 && h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
    return true;
  }
  // 64:ff9b::/96 & 64:ff9b:1::/48 NAT64
  if (h[0] === 0x0064 && h[1] === 0xff9b) {
    if (h[2] === 0 && h[3] === 0 && h[4] === 0 && h[5] === 0) {
      return isPrivateOrReservedIpv4(ipv4FromHextets(h[6], h[7]));
    }
    if (h[2] === 1) return true;
  }
  // 100::/64 discard-only
  if (h[0] === 0x0100 && h[1] === 0 && h[2] === 0 && h[3] === 0) return true;
  // 2001:db8::/32 documentation & 2001::/32 Teredo
  if (h[0] === 0x2001 && (h[1] === 0x0db8 || h[1] === 0x0000)) return true;
  // 2002::/16 6to4
  if (h[0] === 0x2002) {
    return isPrivateOrReservedIpv4(ipv4FromHextets(h[1], h[2]));
  }
  // fc00::/7 unique local address
  if ((h[0] & 0xfe00) === 0xfc00) return true;
  // fe80::/10 link-local
  if ((h[0] & 0xffc0) === 0xfe80) return true;
  // fec0::/10 deprecated site-local
  if ((h[0] & 0xffc0) === 0xfec0) return true;
  // ff00::/8 multicast
  if ((h[0] & 0xff00) === 0xff00) return true;
  return false;
}

function isPrivateOrReservedIp(rawIp) {
  const cleaned = stripHostBrackets(rawIp).split('%')[0];
  const family = net.isIP(cleaned);
  if (family === 4) return isPrivateOrReservedIpv4(cleaned);
  if (family === 6) return isPrivateOrReservedIpv6(cleaned);
  return false;
}

function isBlockedHostname(rawHostname) {
  const host = stripHostBrackets(rawHostname).toLowerCase().replace(/\.+$/, '');
  if (!host) return true;

  const ipCandidate = host.split('%')[0];
  const ipFamily = net.isIP(ipCandidate);
  if (ipFamily === 4) return isPrivateOrReservedIpv4(ipCandidate);
  if (ipFamily === 6) return isPrivateOrReservedIpv6(ipCandidate);

  if (
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.localdomain') ||
    host.endsWith('.internal') ||
    host.endsWith('.home.arpa') ||
    host.endsWith('.lan')
  ) {
    return true;
  }

  // 无点号的单段主机名通常指向本机或内网服务（如 intranet、metadata）
  if (!host.includes('.')) {
    return true;
  }

  return false;
}

function validateHttpUrl(rawUrl, options = {}) {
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
  if (options.allowPrivateNetwork !== true && isBlockedHostname(parsed.hostname)) {
    return { ok: false, code: 'BLOCKED_HOST', message: '不允许访问本机或内网地址' };
  }

  return { ok: true, url: parsed.href, parsed };
}

async function resolveAndValidatePublicHost(rawHostname, options = {}) {
  const host = stripHostBrackets(rawHostname).toLowerCase();
  if (!host) {
    return { ok: false, code: 'INVALID_URL', message: 'URL 缺少有效主机名' };
  }

  if (options.allowPrivateNetwork === true) {
    const ipFamily = net.isIP(host);
    if (ipFamily) {
      return { ok: true, address: host, family: ipFamily };
    }
    return { ok: true, hostname: host };
  }

  if (isBlockedHostname(host)) {
    return { ok: false, code: 'BLOCKED_HOST', message: '不允许访问本机或内网地址' };
  }

  const ipFamily = net.isIP(host);
  if (ipFamily) {
    return { ok: true, address: host, family: ipFamily };
  }

  const lookup = typeof options.lookupImpl === 'function'
    ? options.lookupImpl
    : (h, opts) => dns.promises.lookup(h, opts);

  let records;
  try {
    records = await lookup(host, { all: true, verbatim: true });
  } catch (error) {
    return {
      ok: false,
      code: 'DNS_ERROR',
      message: (error && error.message) || 'ENOTFOUND'
    };
  }

  const list = Array.isArray(records) ? records : (records ? [records] : []);
  if (!list.length) {
    return { ok: false, code: 'DNS_ERROR', message: 'ENOTFOUND' };
  }

  for (const record of list) {
    const addr = record && record.address;
    if (!addr || isPrivateOrReservedIp(addr)) {
      return { ok: false, code: 'BLOCKED_HOST', message: '不允许访问本机或内网地址' };
    }
  }

  const first = list[0];
  return {
    ok: true,
    address: first.address,
    family: first.family || net.isIP(first.address) || 4,
    addresses: list
  };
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
  normalizeLocalJsonPath,
  createPathAuthorizer,
  resolveContainedAssetPath,
  isPrivateOrReservedIp,
  isBlockedHostname,
  validateHttpUrl,
  resolveAndValidatePublicHost,
  isUnsafeAssetScheme,
  stripLottieExpressions
};
