// Admin security: session secret, login throttling, same-origin check and response headers.
const crypto = require('crypto');
const { getClient } = require('./supabaseClient');

const DEFAULT_SECRET = 'change-this-secret-in-.env';
const WINDOW_MS = 15 * 60 * 1000;
const MAX_FAILS_PER_IP = 5;
const MAX_FAILS_ALL = 40;

// ---------- secrets ----------
// Read when a request arrives (not when the file loads): on Cloudflare the secrets only
// exist once the first request is being handled.
function sha256(s) { return crypto.createHash('sha256').update(String(s)).digest('hex'); }

// -> { secret, source: 'SESSION_SECRET' | 'ADMIN_PASSWORD' | 'none' }
function sessionSecret() {
  const s = process.env.SESSION_SECRET;
  if (s && s.length >= 16 && s !== DEFAULT_SECRET) return { secret: s, source: 'SESSION_SECRET' };
  // Not set (or too short): derive one from the admin password so it is never the public default.
  if (process.env.ADMIN_PASSWORD) return { secret: sha256('norden-session:' + process.env.ADMIN_PASSWORD), source: 'ADMIN_PASSWORD' };
  return { secret: '', source: 'none' };
}

// Compares two strings without leaking, through timing, how many characters matched.
function safeEqual(a, b) {
  const x = Buffer.from(sha256(a), 'hex'), y = Buffer.from(sha256(b), 'hex');
  return crypto.timingSafeEqual(x, y);
}

function clientIp(req) { return req.get('cf-connecting-ip') || req.ip || 'unknown'; }
function ipHash(req) { return sha256('ip:' + sessionSecret().secret + ':' + clientIp(req)).slice(0, 32); }

// ---------- login throttle ----------
// Database table when it exists, otherwise a per-instance memory list.
const memory = [];
function prune() { const cut = Date.now() - WINDOW_MS; while (memory.length && memory[0].at < cut) memory.shift(); }

async function failuresSince(hash) {
  const since = new Date(Date.now() - WINDOW_MS).toISOString();
  try {
    const { data, error } = await getClient().from('login_attempts').select('ip_hash').eq('ok', false).gte('created_at', since);
    if (error) throw error;
    return { mine: (data || []).filter(r => r.ip_hash === hash).length, all: (data || []).length };
  } catch (e) {
    prune();
    const fails = memory.filter(m => !m.ok);
    return { mine: fails.filter(m => m.hash === hash).length, all: fails.length };
  }
}
async function isLocked(req) {
  const f = await failuresSince(ipHash(req));
  return f.mine >= MAX_FAILS_PER_IP || f.all >= MAX_FAILS_ALL;
}
async function recordAttempt(req, ok) {
  const hash = ipHash(req);
  memory.push({ hash, ok, at: Date.now() });
  try {
    const { error } = await getClient().from('login_attempts').insert([{ ip_hash: hash, ok }]);
    if (error) throw error;
    // keep the table small
    await getClient().from('login_attempts').delete().lt('created_at', new Date(Date.now() - 86400000).toISOString());
  } catch (e) { /* table not created yet: memory is used */ }
}
function resetMemory() { memory.length = 0; }

// ---------- same-origin check for admin forms (stops other sites posting as you) ----------
function sameOriginOnly(req, res, next) {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  const host = req.get('host');
  const origin = req.get('origin');
  const fetchSite = req.get('sec-fetch-site');
  let ok = true;
  if (origin && origin !== 'null') { try { ok = new URL(origin).host === host; } catch (e) { ok = false; } }
  else if (origin === 'null') ok = false;
  else if (fetchSite) ok = fetchSite === 'same-origin' || fetchSite === 'none';
  else if (req.get('referer')) { try { ok = new URL(req.get('referer')).host === host; } catch (e) { ok = false; } }
  if (!ok) return res.status(403).send('Blocked: this request did not come from your own admin pages.');
  next();
}

// ---------- response headers ----------
const CSP = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline'",
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self' data:",
  "img-src 'self' data: blob: https:",
  "connect-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "frame-ancestors 'self'"
].join('; ');

function securityHeaders(req, res, next) {
  res.set('X-Content-Type-Options', 'nosniff');
  res.set('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.set('X-Frame-Options', 'SAMEORIGIN');
  res.set('Content-Security-Policy', CSP);
  res.set('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=()');
  res.set('Cross-Origin-Opener-Policy', 'same-origin');
  if (req.secure) res.set('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  if (/^\/admin(\/|$)/.test(req.path)) { res.set('Cache-Control', 'no-store'); res.set('Pragma', 'no-cache'); }
  next();
}

// ---------- uploads: check what the file really is, not what the browser says ----------
function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4E && buf[3] === 0x47) return 'png';
  if (buf[0] === 0xFF && buf[1] === 0xD8 && buf[2] === 0xFF) return 'jpg';
  if (buf.slice(0, 4).toString('ascii') === 'GIF8') return 'gif';
  if (buf.slice(0, 4).toString('ascii') === 'RIFF' && buf.slice(8, 12).toString('ascii') === 'WEBP') return 'webp';
  return '';
}
// Office files and zips start with "PK", PDFs with "%PDF", old Office files with D0 CF 11 E0.
function fileMatchesExt(ext, buf) {
  if (!buf || buf.length < 4) return false;
  const e = String(ext || '').toLowerCase();
  const pk = buf[0] === 0x50 && buf[1] === 0x4B;
  if (['.xlsx', '.xlsm', '.docx', '.zip'].includes(e)) return pk;
  if (e === '.pdf') return buf.slice(0, 4).toString('ascii') === '%PDF';
  if (['.xls', '.doc'].includes(e)) return buf[0] === 0xD0 && buf[1] === 0xCF && buf[2] === 0x11 && buf[3] === 0xE0;
  return false;
}

module.exports = {
  DEFAULT_SECRET, MAX_FAILS_PER_IP, WINDOW_MS, sessionSecret, safeEqual, clientIp, ipHash,
  isLocked, recordAttempt, resetMemory, sameOriginOnly, securityHeaders, CSP, sniffImage, fileMatchesExt
};
