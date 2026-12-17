require('dotenv').config();
const express = require('express');
const session = require('express-session');
const path = require('path');
const SupabaseSessionStore = require('./lib/sessionStore');
const bodyParser = require('./lib/bodyParser');
const security = require('./lib/security');

const publicRoutes = require('./routes/public');
const adminRoutes = require('./routes/admin');
const checkoutRoutes = require('./routes/checkout');
const callRoutes = require('./routes/calls');
const quoteRoutes = require('./routes/quotes');

const app = express();

// Behind Cloudflare the visitor's real address/protocol arrive in headers.
app.set('trust proxy', true);
app.disable('x-powered-by');

// Security headers on every response, and keep private areas out of search engines.
app.use((req, res, next) => {
  if (/^\/(admin|checkout|download|chapa|call\/(book|slots|return)|quote\/(submit|thanks))(\/|$)/.test(req.path)) res.set('X-Robots-Tag', 'noindex, nofollow');
  security.securityHeaders(req, res, next);
});

// No `app.set('view engine', ...)` here on purpose — every route renders
// through lib/render.js (bundled, precompiled templates) instead of Express's
// default fs-based view lookup, so the exact same code path runs locally and
// on Cloudflare.

app.use(bodyParser.urlencoded());
app.use(bodyParser.json());

// Local development only. On Cloudflare there is no __dirname, and there's no
// need for this anyway: the [assets] setting in wrangler.toml makes Cloudflare
// serve everything in /public itself, before this code ever runs.
if (typeof __dirname !== 'undefined') {
  app.use(express.static(path.join(__dirname, 'public')));
}

const SESSION_MAX_AGE = 1000 * 60 * 60 * 8; // 8 hours

// The session middleware is built on the first request, not when the file loads: on
// Cloudflare the secrets (SESSION_SECRET, ADMIN_PASSWORD) only exist once a request is
// being handled. If no secret exists at all, nobody can log in to the admin.
const sessionStore = new SupabaseSessionStore({ ttlMs: SESSION_MAX_AGE });
let sessionMiddleware = null, sessionKey = '';
app.use((req, res, next) => {
  const { secret } = security.sessionSecret();
  if (!secret) {
    req.sessionConfigured = false;
    req.session = { destroy: cb => cb && cb(), regenerate: cb => cb && cb(), save: cb => cb && cb() };
    return next();
  }
  if (!sessionMiddleware || sessionKey !== secret) {
    sessionKey = secret;
    sessionMiddleware = session({
      store: sessionStore, secret, resave: false, saveUninitialized: false,
      cookie: { maxAge: SESSION_MAX_AGE, httpOnly: true, sameSite: 'lax', secure: 'auto' }
    });
  }
  req.sessionConfigured = true;
  sessionMiddleware(req, res, next);
});

app.use('/', publicRoutes);
app.use('/', checkoutRoutes);
app.use('/', callRoutes);
app.use('/', quoteRoutes);
app.use('/admin', adminRoutes);

// Friendly, branded 404 (marked noindex so it never gets listed in Google).
app.use(async (req, res) => {
  try {
    const store = require('./lib/store');
    const content = await store.getContent();
    const lang = /^\/am(\/|$)/.test(req.path) ? 'am' : 'en';
    return publicRoutes.notFound(req, res, lang, content);
  } catch (e) {
    res.status(404).send('Page not found.');
  }
});

// Friendly fallback for unhandled errors — most commonly a missing/incorrect
// SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY, or CHAPA_SECRET_KEY in .env.
app.use((err, req, res, next) => {
  console.error(err);
  const hint = /SUPABASE/.test(err.message)
    ? 'The database is not configured yet — add SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY to your .env file (see README).'
    : 'Something went wrong loading this page. Check the server logs for details.';
  res.status(500).send(`<div style="font-family:sans-serif; max-width:520px; margin:80px auto; padding:24px; border:1px solid #eee; border-radius:8px;"><h2 style="margin-top:0;">Configuration needed</h2><p>${hint}</p></div>`);
});

// Only start a listening server when run directly with Node (local dev, or any
// traditional host). On Cloudflare, worker/entry.js imports `app` itself and
// wraps it — Workers don't use app.listen() at all.
if (require.main === module) {
  const PORT = process.env.PORT || 3000;
  app.listen(PORT, () => {
    console.log(`Norden Trading website running at http://localhost:${PORT}`);
    console.log(`Admin panel at http://localhost:${PORT}/admin/login`);
  });
}

module.exports = app;
