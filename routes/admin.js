const express = require('express');
const router = express.Router();
const multer = require('multer');
const store = require('../lib/store');
const { uploadImage } = require('../lib/upload');
const files = require('../lib/files');
const seo = require('../lib/seo');
const catalog = require('../lib/catalog');
const { requireAdmin } = require('../lib/auth');
const { render } = require('../lib/render');
const calls = require('../lib/calls');
const chapa = require('../lib/chapa');
const menu = require('../lib/menu');
const builder = require('../lib/pages');
const quotes = require('../lib/quotes');
const security = require('../lib/security');
const notify = require('../lib/notify');

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)) {
      return cb(new Error('Only image files are allowed.'));
    }
    cb(null, true);
  }
});

// Product forms carry a cover image AND a downloadable file (Excel/Word/PDF).
const productUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 15 * 1024 * 1024 },
  fileFilter: (req, file, cb) => {
    if (file.fieldname === 'image_file') {
      if (!/^image\/(png|jpe?g|webp|gif)$/.test(file.mimetype)) return cb(new Error('Cover image must be PNG, JPG, WEBP or GIF.'));
    }
    // product_file is checked in the route handler (see checkProductFile) so the
    // message can say exactly what the server received.
    cb(null, true);
  }
}).fields([{ name: 'image_file', maxCount: 1 }, { name: 'product_file', maxCount: 1 }]);

// ---------- Login ----------
// Every admin form must come from your own admin pages (stops other websites from posting as you).
router.use(security.sameOriginOnly);

router.get('/login', (req, res) => {
  if (req.session.isAdmin) return res.redirect('/admin');
  res.send(render('admin/login', { error: req.sessionConfigured ? null : 'The admin login is not set up yet. Add the ADMIN_PASSWORD secret to your website settings.' }));
});

router.post('/login', async (req, res, next) => {
  try {
    if (!req.sessionConfigured) return res.status(503).send(render('admin/login', { error: 'The admin login is not set up yet. Add the ADMIN_PASSWORD secret to your website settings.' }));
    if (await security.isLocked(req)) return res.status(429).send(render('admin/login', { error: 'Too many wrong passwords. Please wait 15 minutes and try again.' }));
    const password = String((req.body || {}).password || '');
    const expected = process.env.ADMIN_PASSWORD || '';
    if (password && expected && security.safeEqual(password, expected)) {
      await security.recordAttempt(req, true);
      // A fresh session id at login, so an id planted earlier is worthless.
      return req.session.regenerate(err => {
        if (err) return next(err);
        req.session.isAdmin = true;
        req.session.save(e => (e ? next(e) : res.redirect('/admin')));
      });
    }
    await security.recordAttempt(req, false);
    res.status(401).send(render('admin/login', { error: 'Incorrect password.' }));
  } catch (err) { next(err); }
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => { res.clearCookie('connect.sid'); res.redirect('/admin/login'); });
});

router.use(requireAdmin); // everything below requires login

// ---------- Dashboard ----------
router.get('/', async (req, res, next) => {
  try {
    const stats = await store.getStats();
    const cs = await calls.getSettingsSafe();
    const newCalls = cs.ready && calls.flag(cs.s.notify_admin) ? await calls.countNewSafe() : 0;
    const newQuotes = await quotes.countNewSafe();
    res.send(render('admin/dashboard', { ...stats, newCalls, newQuotes }));
  } catch (err) { next(err); }
});

// ---------- Site content (text + images) ----------
router.get('/content', async (req, res, next) => {
  try {
    const content = await store.getContent();
    res.send(render('admin/content', { content, saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});

router.post('/content', upload.single('about_image_file'), async (req, res, next) => {
  try {
    const content = await store.getContent();
    const updates = {};
    Object.keys(content).forEach(key => {
      if (key === 'about_image') return; // handled via file upload below
      const en = req.body[`${key}_en`];
      const am = req.body[`${key}_am`];
      updates[key] = { en: en !== undefined ? en : content[key].en, am: am !== undefined ? am : content[key].am };
    });
    ['seo_title', 'seo_description'].forEach(key => {
      updates[key] = { en: (req.body[`${key}_en`] || '').trim(), am: (req.body[`${key}_am`] || '').trim() };
    });
    if (req.file) {
      const url = await uploadImage(req.file, 'content');
      updates.about_image = { en: url, am: url };
    }
    await store.updateContent(updates);
    res.redirect('/admin/content?saved=1');
  } catch (err) { next(err); }
});

// ---------- Services (with prices used at checkout) ----------
// Google title / description typed in the admin panel (all optional)
// The extra text of a service page: about, what you get, turnaround and questions.
function serviceContent(body) {
  const cut = (k, n) => String(body[k] || '').trim().slice(0, n);
  const out = {};
  ['en', 'am'].forEach(l => {
    const d = cut('sc_details_' + l, 4000), g = cut('sc_deliver_' + l, 1500), t = cut('sc_turn_' + l, 120);
    if (d) out['details_' + l] = d; if (g) out['deliver_' + l] = g; if (t) out['turn_' + l] = t;
  });
  const faq = [];
  for (let i = 1; i <= 4; i++) {
    const q = cut('sc_q' + i + '_en', 200), a = cut('sc_a' + i + '_en', 1200);
    if (q && a) faq.push({ q_en: q, a_en: a, q_am: cut('sc_q' + i + '_am', 200), a_am: cut('sc_a' + i + '_am', 1200) });
  }
  if (faq.length) out.faq = faq;
  return out;
}

function seoFields(body) {
  const out = {};
  ['seo_title_en', 'seo_title_am', 'seo_desc_en', 'seo_desc_am', 'image_alt_en', 'image_alt_am'].forEach(k => {
    if (body[k] !== undefined) out[k] = String(body[k] || '').trim().slice(0, k.startsWith('image_alt') ? 160 : k.indexOf('title') > 0 ? 120 : 320);
  });
  return out;
}

router.get('/services', async (req, res, next) => {
  try {
    const services = await store.listServices();
    res.send(render('admin/services', { services }));
  } catch (err) { next(err); }
});

router.post('/services', upload.single('image_file'), async (req, res, next) => {
  try {
    const { title_en, title_am, desc_en, desc_am, price, currency } = req.body;
    const image = req.file ? await uploadImage(req.file, 'services') : '';
    await store.createService({ title_en, title_am, desc_en, desc_am, price: Number(price) || 0, currency, image, ...seoFields(req.body), content: serviceContent(req.body) });
    res.redirect('/admin/services');
  } catch (err) { next(err); }
});

router.post('/services/:id/update', upload.single('image_file'), async (req, res, next) => {
  try {
    const { title_en, title_am, desc_en, desc_am, price, currency, order } = req.body;
    const fields = {
      title_en, title_am, desc_en, desc_am,
      price: Number(price) || 0,
      currency: currency || 'ETB',
      order: Number(order) || undefined,
      active: req.body.active === 'on',
      ...seoFields(req.body),
      content: serviceContent(req.body)
    };
    if (req.file) fields.image = await uploadImage(req.file, 'services');
    await store.updateService(Number(req.params.id), fields);
    res.redirect('/admin/services');
  } catch (err) { next(err); }
});

router.post('/services/:id/delete', async (req, res, next) => {
  try {
    await store.deleteService(Number(req.params.id));
    res.redirect('/admin/services');
  } catch (err) { next(err); }
});

// ---------- Repeatable content blocks (about features / why-us / process) ----------
const ALLOWED_SECTIONS = ['about_features', 'why_us', 'process'];

router.get('/blocks/:section', async (req, res, next) => {
  try {
    const { section } = req.params;
    if (!ALLOWED_SECTIONS.includes(section)) return res.status(404).send('Unknown section');
    const items = await store.listBlocks(section);
    res.send(render('admin/blocks', { section, items }));
  } catch (err) { next(err); }
});

router.post('/blocks/:section', async (req, res, next) => {
  try {
    const { section } = req.params;
    if (!ALLOWED_SECTIONS.includes(section)) return res.status(404).send('Unknown section');
    const { title_en, title_am, body_en, body_am } = req.body;
    await store.createBlock(section, { title_en, title_am, body_en, body_am });
    res.redirect(`/admin/blocks/${section}`);
  } catch (err) { next(err); }
});

router.post('/blocks/:section/:id/update', async (req, res, next) => {
  try {
    const { section, id } = req.params;
    if (!ALLOWED_SECTIONS.includes(section)) return res.status(404).send('Unknown section');
    const { title_en, title_am, body_en, body_am, order } = req.body;
    await store.updateBlock(section, Number(id), { title_en, title_am, body_en, body_am, order: Number(order) || undefined });
    res.redirect(`/admin/blocks/${section}`);
  } catch (err) { next(err); }
});

router.post('/blocks/:section/:id/delete', async (req, res, next) => {
  try {
    const { section, id } = req.params;
    if (!ALLOWED_SECTIONS.includes(section)) return res.status(404).send('Unknown section');
    await store.deleteBlock(section, Number(id));
    res.redirect(`/admin/blocks/${section}`);
  } catch (err) { next(err); }
});

// ---------- Project gallery ----------
router.get('/gallery', async (req, res, next) => {
  try {
    const items = await store.listGallery();
    res.send(render('admin/gallery', { items, saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});

router.post('/gallery', upload.single('image_file'), async (req, res, next) => {
  try {
    if (!req.file) return res.redirect('/admin/gallery');
    const image = await uploadImage(req.file, 'gallery');
    await store.addGalleryItem({ image, caption_en: req.body.caption_en, caption_am: req.body.caption_am, alt_en: req.body.alt_en, alt_am: req.body.alt_am });
    res.redirect('/admin/gallery');
  } catch (err) { next(err); }
});

router.post('/gallery/:id/update', async (req, res, next) => {
  try {
    const cut = (v) => String(v || '').trim().slice(0, 160);
    await store.updateGalleryItem(Number(req.params.id), {
      caption_en: cut(req.body.caption_en), caption_am: cut(req.body.caption_am), alt_en: cut(req.body.alt_en), alt_am: cut(req.body.alt_am)
    });
    res.redirect('/admin/gallery?saved=1');
  } catch (err) { next(err); }
});

router.post('/gallery/:id/delete', async (req, res, next) => {
  try {
    await store.deleteGalleryItem(Number(req.params.id));
    res.redirect('/admin/gallery');
  } catch (err) { next(err); }
});

// ---------- Products (downloadable files sold through Chapa) ----------
// Turns a raw storage/database error into something an admin can act on.
function explainError(err) {
  const m = String((err && err.message) || err || 'Unknown error');
  if (/bucket not found/i.test(m)) return 'Upload failed: the storage bucket does not exist. Run migrations/002_products_and_seo.sql in Supabase (or create a private bucket named "products").';
  if (/row-level security|not authorized|unauthorized|invalid (jwt|api key)/i.test(m)) return 'Upload failed: Supabase rejected the request. Check that SUPABASE_SERVICE_ROLE_KEY is the service role key (not the anon key).';
  if (/relation .* does not exist|could not find the table|schema cache/i.test(m)) return 'The products table does not exist yet. Run migrations/002_products_and_seo.sql in the Supabase SQL Editor.';
  if (/duplicate key|already exists/i.test(m)) return 'A product with that web address already exists. Change the slug and try again.';
  if (/file too large|LIMIT_FILE_SIZE/i.test(m)) return 'That file is too large (limit 15 MB for files, 5 MB for images).';
  return 'Save failed: ' + m;
}

function checkProductFile(f) {
  if (!f) return '';
  if (files.isAllowedUpload(f) && !security.fileMatchesExt(files.resolveExt(f), f.buffer)) return 'The content of that file does not match its type. Please save it again from Excel, Word or your PDF program and upload it once more.';
  if (files.isAllowedUpload(f)) return '';
  return `That file type is not allowed. Use Excel, Word, PDF or ZIP. (Received name: "${f.originalname || 'none'}", type: "${f.mimetype || 'none'}")`;
}

function productFields(body, cats) {
  return {
    category: (cats || catalog.CATEGORIES).some(c => c.key === body.category) ? body.category : 'other',
    title_en: (body.title_en || '').trim(), title_am: (body.title_am || '').trim(),
    desc_en: (body.desc_en || '').trim(), desc_am: (body.desc_am || '').trim(),
    price: Number(body.price) || 0,
    currency: (body.currency || 'ETB').trim() || 'ETB',
    ...seoFields(body)
  };
}

router.get('/products', async (req, res, next) => {
  try {
    let products = [];
    let setupNeeded = false;
    try { products = await store.listProducts(); } catch (e) { setupNeeded = true; }
    const storage = await files.checkBucket();
    res.send(render('admin/products', { products, categories: await catalog.loadCategories(), setupNeeded, storage, error: req.query.error || '', saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});

router.post('/products', (req, res, next) => {
  productUpload(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return res.redirect('/admin/products?error=' + encodeURIComponent(explainError(uploadErr)));
      const f = productFields(req.body, await catalog.loadCategories());
      if (!f.title_en) return res.redirect('/admin/products?error=' + encodeURIComponent('Please enter an English title.'));
      const upFile = req.files && req.files.product_file && req.files.product_file[0];
      if (!upFile) return res.redirect('/admin/products?error=' + encodeURIComponent('Please choose the file customers will download.'));
      const badFile = checkProductFile(upFile);
      if (badFile) return res.redirect('/admin/products?error=' + encodeURIComponent(badFile));
      const upImage = req.files && req.files.image_file && req.files.image_file[0];

      // Slug = the readable web address, e.g. /products/building-boq-template
      let slug = seo.slugify(req.body.slug) || seo.slugify(f.title_en) || 'product';
      const existing = await store.listProducts();
      if (existing.some(p => p.slug === slug)) slug = `${slug}-${existing.length + 1}`;

      const stored = await files.uploadProductFile(upFile);
      const image = upImage ? await uploadImage(upImage, 'products') : '';
      await store.createProduct({ ...f, slug, ...stored, image });
      res.redirect('/admin/products?saved=1');
    } catch (err) { console.error('product create failed:', err); res.redirect('/admin/products?error=' + encodeURIComponent(explainError(err))); }
  });
});

router.post('/products/:id/update', (req, res, next) => {
  productUpload(req, res, async (uploadErr) => {
    try {
      if (uploadErr) return res.redirect('/admin/products?error=' + encodeURIComponent(explainError(uploadErr)));
      const id = Number(req.params.id);
      const current = await store.getProduct(id);
      if (!current) return res.redirect('/admin/products');
      const fields = {
        ...productFields(req.body, await catalog.loadCategories()),
        slug: seo.slugify(req.body.slug) || current.slug,
        order: Number(req.body.order) || undefined,
        active: req.body.active === 'on'
      };
      const upFile = req.files && req.files.product_file && req.files.product_file[0];
      const upImage = req.files && req.files.image_file && req.files.image_file[0];
      const badFile = checkProductFile(upFile);
      if (badFile) return res.redirect('/admin/products?error=' + encodeURIComponent(badFile));
      if (upFile) {
        Object.assign(fields, await files.uploadProductFile(upFile));
        await files.removeProductFile(current.file_path); // replace, don't pile up old versions
      }
      if (upImage) fields.image = await uploadImage(upImage, 'products');
      await store.updateProduct(id, fields);
      res.redirect('/admin/products?saved=1');
    } catch (err) { console.error('product update failed:', err); res.redirect('/admin/products?error=' + encodeURIComponent(explainError(err))); }
  });
});

router.post('/products/:id/delete', async (req, res, next) => {
  try {
    const id = Number(req.params.id);
    const current = await store.getProduct(id);
    await store.deleteProduct(id);
    if (current) await files.removeProductFile(current.file_path);
    res.redirect('/admin/products');
  } catch (err) { next(err); }
});

// ---------- Orders (from Chapa checkout) ----------
router.get('/orders', async (req, res, next) => {
  try {
    const orders = await store.listOrders();
    res.send(render('admin/orders', { orders }));
  } catch (err) { next(err); }
});

// ---------- Calls (live + scheduled) ----------
router.get('/calls', async (req, res, next) => {
  try {
    const showAll = req.query.show === 'all';
    const cs = await calls.getSettingsSafe();
    let bookings = [];
    let ready = cs.ready;
    if (ready) {
      try { bookings = await calls.listBookings({ paidOnly: !showAll }); } catch (e) { ready = false; }
    }
    bookings = bookings.map(b => ({
      ...b,
      tel: calls.telHref(b.customer_phone) || ('tel:' + b.customer_phone),
      wa: calls.waHref(b.customer_phone, ''),
      when: b.slot_start ? calls.formatSlot(b.slot_start, 'en') : ''
    }));
    res.send(render('admin/calls', {
      bookings, ready, showAll, live: calls.flag(cs.s.live_enabled), saved: req.query.saved === '1'
    }));
  } catch (err) { next(err); }
});

router.post('/calls/live-toggle', async (req, res, next) => {
  try {
    const cs = await calls.getSettingsSafe();
    await calls.saveSettings({ live_enabled: calls.flag(cs.s.live_enabled) ? 'off' : 'on' });
    res.redirect('/admin/calls?saved=1');
  } catch (err) { next(err); }
});

router.post('/calls/:id/status', async (req, res, next) => {
  try {
    const status = ['new', 'confirmed', 'done', 'cancelled'].includes(req.body.call_status) ? req.body.call_status : 'new';
    await calls.updateCallStatus(Number(req.params.id), status, String(req.body.admin_note || '').slice(0, 300));
    res.redirect('/admin/calls?saved=1');
  } catch (err) { next(err); }
});

// ---------- Payments (Chapa) ----------
async function renderPayments(req, res, { saved, msg, ok }) {
  const { key, source } = await chapa.getSecretKey();
  const base = (process.env.APP_BASE_URL && !/localhost|127\.0\.0\.1/i.test(process.env.APP_BASE_URL))
    ? process.env.APP_BASE_URL.replace(/\/+$/, '') : `https://${req.get('host')}`;
  res.send(render('admin/payments', {
    info: { ...chapa.describeKey(key), source },
    urls: { orders: base + '/chapa/webhook', calls: base + '/chapa/call-webhook' },
    saved: !!saved, msg: msg || '', ok: ok !== false
  }));
}

router.get('/payments', async (req, res, next) => {
  try { await renderPayments(req, res, { saved: req.query.saved === '1' }); } catch (err) { next(err); }
});

router.post('/payments', async (req, res, next) => {
  try {
    const key = String(req.body.chapa_secret_key || '').trim();
    if (!key) return renderPayments(req, res, { msg: 'Paste your Chapa secret key first.', ok: false });
    if (/\s/.test(key) || key.length < 16) return renderPayments(req, res, { msg: 'That does not look like a Chapa secret key. Copy it again without spaces.', ok: false });
    await chapa.saveSecretKey(key);
    let msg = 'Chapa key saved.';
    if (req.body.test === '1') { const t = await chapa.testConnection(); msg += ' ' + t.message; return renderPayments(req, res, { saved: true, msg, ok: t.ok }); }
    if (!/^CHASECK/i.test(key)) return renderPayments(req, res, { saved: true, ok: false, msg: msg + ' Note: Chapa secret keys normally start with CHASECK. Please use Save and test to check it.' });
    res.redirect('/admin/payments?saved=1');
  } catch (err) { next(err); }
});

router.post('/payments/test', async (req, res, next) => {
  try {
    const t = await chapa.testConnection();
    await renderPayments(req, res, { msg: t.message, ok: t.ok });
  } catch (err) { next(err); }
});

router.post('/payments/remove', async (req, res, next) => {
  try { await chapa.removeSecretKey(); res.redirect('/admin/payments?saved=1'); } catch (err) { next(err); }
});

// ---------- Quote requests ----------
router.get('/quotes', async (req, res, next) => {
  try {
    const showAll = req.query.show === 'all';
    let items = [], ready = true;
    try { items = await quotes.list({ showAll }); } catch (e) { ready = false; }
    items = items.map(q => ({ ...q, tel: calls.telHref(q.phone) || ('tel:' + q.phone), wa: calls.waHref(q.phone, '') }));
    res.send(render('admin/quotes', { items, ready, showAll, saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});
router.post('/quotes/:id/update', async (req, res, next) => {
  try { await quotes.update(Number(req.params.id), req.body.status, req.body.admin_note); res.redirect('/admin/quotes?saved=1'); } catch (err) { next(err); }
});

// ---------- Product categories ----------
router.get('/product-categories', async (req, res, next) => {
  try {
    const r = await catalog.listForAdmin();
    const products = await store.listProductsSafe().catch(() => []);
    const counts = {};
    products.forEach(p => { counts[p.category] = (counts[p.category] || 0) + 1; });
    res.send(render('admin/product-categories', { rows: r.rows, ready: r.ready, defaults: catalog.CATEGORIES, counts, saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});
router.post('/product-categories/seed', async (req, res, next) => {
  try { await catalog.seedDefaults(); res.redirect('/admin/product-categories?saved=1'); } catch (err) { next(err); }
});
router.post('/product-categories/reorder', async (req, res, next) => {
  try { await catalog.reorder(idList(req.body)); res.json({ ok: true, message: 'Order saved' }); } catch (err) { next(err); }
});
router.post('/product-categories', async (req, res, next) => {
  try {
    if (String(req.body.name_en || '').trim()) await catalog.add(req.body);
    res.redirect('/admin/product-categories?saved=1');
  } catch (err) { next(err); }
});
router.post('/product-categories/:id/update', async (req, res, next) => {
  try { await catalog.update(Number(req.params.id), req.body); res.redirect('/admin/product-categories?saved=1'); } catch (err) { next(err); }
});
router.post('/product-categories/:id/delete', async (req, res, next) => {
  try { await catalog.remove(Number(req.params.id)); res.redirect('/admin/product-categories?saved=1'); } catch (err) { next(err); }
});

// ---------- Menus ----------
function idList(body) { return String(body.ids || '').split(',').map(Number).filter(n => Number.isFinite(n) && n > 0); }

// Every place a menu link can point to, grouped for the drop-down.
async function linkOptions() {
  const [customPages, services, callTypes, homeSections] = await Promise.all([
    builder.listPagesSafe(), store.listServices({ activeOnly: true }).catch(() => []),
    calls.listCategoriesSafe({ activeOnly: true }), builder.listSections('home').catch(() => [])
  ]);
  const slug = (t, id) => require('../lib/seo').slugify(t) || String(id);
  const homeLinks = [];
  const seen = new Set();
  const add = (kind, label) => { const a = builder.BUILTIN[kind] && builder.BUILTIN[kind].anchor; if (a && !seen.has(a)) { seen.add(a); homeLinks.push({ v: '/#' + a, l: label }); } };
  [['about', 'About the company'], ['services', 'Services'], ['call', 'Book a call (home section)'], ['products', 'Templates (home section)'], ['process', 'How we work'], ['why', 'Why choose us'], ['projects', 'Projects'], ['contact', 'Contact']].forEach(x => add(x[0], x[1]));
  homeSections.filter(s => builder.KINDS[s.kind]).forEach(s => homeLinks.push({ v: '/#s-' + s.id, l: (builder.KINDS[s.kind].name) + (s.config && s.config.title_en ? ': ' + s.config.title_en : '') }));
  const groups = [
    { group: 'Website pages', items: [
      { v: '/', l: 'Home page' }, { v: '/company', l: 'Company page' }, { v: '/services', l: 'Services page' }, { v: '/process', l: 'How we work page' },
      { v: '/projects', l: 'Projects page' }, { v: '/contact', l: 'Contact page' }, { v: '/quote', l: 'Request a quote page' }, { v: '/products', l: 'Templates page (all downloads)' }, { v: '/call', l: 'Book a Call page' }
    ].concat(customPages.filter(p => p.active && !builder.SYSTEM_PAGES[p.slug]).map(p => ({ v: '/p/' + p.slug, l: p.title_en }))) },
    { group: 'Scroll to a part of the home page', items: homeLinks }
  ];
  if (callTypes.length) groups.push({ group: 'Call types', items: callTypes.map(c => ({ v: '/call/' + slug(c.title_en, c.id), l: c.title_en })) });
  if (services.length) groups.push({ group: 'Services', items: services.map(s => ({ v: '/services/' + slug(s.title_en, s.id), l: s.title_en })) });
  return groups;
}

function menuFields(body, visibleDefault) {
  return {
    label_en: body.label_en, label_am: body.label_am,
    url: body.link === '__custom' ? body.custom_url : body.link,
    new_tab: body.new_tab === 'on',
    visible: visibleDefault ? true : body.visible === 'on'
  };
}

router.get('/menus', async (req, res, next) => {
  try {
    const [menus, options] = await Promise.all([menu.loadForAdmin(), linkOptions()]);
    const all = [].concat(menus.header || [], menus.footer || [], menus.cta || []);
    const scrollLinks = all.some(r => /^\/#/.test(r.url || ''));
    res.send(render('admin/menus', { menus, ready: menus.ready, options, scrollLinks, saved: req.query.saved === '1', converted: String(req.query.pages || '') }));
  } catch (err) { next(err); }
});
router.post('/menus/reorder', async (req, res, next) => {
  try { await menu.reorder(idList(req.body)); res.json({ ok: true }); } catch (err) { next(err); }
});
router.post('/menus/use-pages', async (req, res, next) => {
  try { const n = await menu.usePageLinks(); res.redirect('/admin/menus?pages=' + n); } catch (err) { next(err); }
});
router.post('/menus/seed/:location', async (req, res, next) => {
  try { await menu.seedDefaults(req.params.location); res.redirect('/admin/menus?saved=1'); } catch (err) { next(err); }
});
router.post('/menus', async (req, res, next) => {
  try { await menu.addItem(req.body.location, menuFields(req.body, true)); res.redirect('/admin/menus?saved=1'); } catch (err) { next(err); }
});
router.post('/menus/:id/update', async (req, res, next) => {
  try { await menu.updateItem(Number(req.params.id), menuFields(req.body, false)); res.redirect('/admin/menus?saved=1'); } catch (err) { next(err); }
});
router.post('/menus/:id/delete', async (req, res, next) => {
  try { await menu.deleteItem(Number(req.params.id)); res.redirect('/admin/menus?saved=1'); } catch (err) { next(err); }
});

// ---------- Pages and the page builder ----------
router.get('/pages', async (req, res, next) => {
  try {
    let list = [], ready = true;
    try { list = await builder.listPages(); } catch (e) { ready = false; }
    const saved = {};
    list.forEach(p => { saved[p.slug] = p; });
    const system = Object.keys(builder.SYSTEM_PAGES).map(s => ({ slug: s, title_en: (saved[s] && saved[s].title_en) || builder.SYSTEM_PAGES[s].title_en }));
    res.send(render('admin/pages', { pages: list.filter(p => !builder.SYSTEM_PAGES[p.slug]), system, ready, saved: req.query.saved === '1' }));
  } catch (err) { next(err); }
});
router.post('/pages', async (req, res, next) => {
  try {
    if (!String(req.body.title_en || '').trim()) return res.redirect('/admin/pages');
    const slug = await builder.createPage(req.body);
    res.redirect('/admin/pages/' + slug + '?saved=1');
  } catch (err) { next(err); }
});
router.get('/pages/:slug', async (req, res, next) => {
  try {
    const slug = req.params.slug, isHome = slug === 'home', isSystem = !!builder.SYSTEM_PAGES[slug];
    let ready = true, sections = [], pageRow = null;
    try {
      if (isSystem) { sections = await builder.ensureSystemPage(slug); pageRow = await builder.getPageOrSystem(slug); }
      else {
        if (!isHome) { pageRow = await builder.getPage(slug); if (!pageRow) return res.redirect('/admin/pages'); }
        sections = isHome ? await builder.ensureHome() : await builder.listSections(slug);
      }
    } catch (e) {
      ready = false;
      if (isHome) sections = builder.HOME_ORDER.map(k => ({ id: 'b-' + k, kind: k, config: {}, visible: true }));
      if (isSystem) { sections = builder.systemDefault(slug); pageRow = await builder.getPageOrSystem(slug); }
    }
    if (isHome) {
      const content = await store.getContent().catch(() => null);
      sections = sections.map(s => (s.kind === 'hero' ? { ...s, config: { ...builder.heroDefaults(content), ...(s.config || {}) } } : s));
    }
    const available = Object.keys(builder.BUILTIN).filter(k => !sections.some(s => s.kind === k) && (isHome || !builder.BUILTIN[k].homeOnly));
    res.send(render('admin/page-builder', {
      slug, isHome, isSystem, pageRow: pageRow || {}, sections, builtin: builder.BUILTIN, kinds: builder.KINDS, editable: builder.EDITABLE, available,
      ready, saved: req.query.saved === '1', editing: String(req.query.edit || '')
    }));
  } catch (err) { next(err); }
});
router.post('/pages/:slug/update', async (req, res, next) => {
  try { await builder.updatePage(req.params.slug, { ...req.body, active: req.body.active === 'on' }); res.redirect('/admin/pages/' + req.params.slug + '?saved=1'); } catch (err) { next(err); }
});
router.post('/pages/:slug/delete', async (req, res, next) => {
  try { if (builder.SYSTEM_PAGES[req.params.slug]) return res.redirect('/admin/pages/' + req.params.slug); await builder.deletePage(req.params.slug); res.redirect('/admin/pages?saved=1'); } catch (err) { next(err); }
});
router.post('/pages/:slug/reorder', async (req, res, next) => {
  try { await builder.reorderSections(idList(req.body)); res.json({ ok: true }); } catch (err) { next(err); }
});
router.post('/pages/:slug/sections', async (req, res, next) => {
  try {
    const slug = req.params.slug, kind = String(req.body.kind || '');
    if (slug === 'home') await builder.ensureHome();
    else if (builder.SYSTEM_PAGES[slug]) await builder.ensureSystemPage(slug);
    const bi = builder.BUILTIN[kind];
    if (bi && bi.homeOnly && slug !== 'home') return res.redirect('/admin/pages/' + slug);
    const id = await builder.addSection(slug, kind);
    res.redirect('/admin/pages/' + slug + '?saved=1' + ((builder.KINDS[kind] || builder.EDITABLE[kind]) ? '&edit=' + id : '') + '#section-' + id);
  } catch (err) { next(err); }
});
router.post('/sections/:id/toggle', async (req, res, next) => {
  try {
    const s = await builder.getSection(Number(req.params.id));
    if (s) { await builder.updateSection(s.id, { visible: !s.visible }); return res.redirect('/admin/pages/' + s.page_slug + '#section-' + s.id); }
    res.redirect('/admin/pages');
  } catch (err) { next(err); }
});
router.post('/sections/:id/delete', async (req, res, next) => {
  try {
    const s = await builder.getSection(Number(req.params.id));
    if (s) await builder.deleteSection(s.id);
    res.redirect('/admin/pages/' + (s ? s.page_slug : '') + '?saved=1');
  } catch (err) { next(err); }
});
router.post('/sections/:id/update', upload.single('image_file'), async (req, res, next) => {
  try {
    const s = await builder.getSection(Number(req.params.id));
    if (!s || !(builder.KINDS[s.kind] || builder.EDITABLE[s.kind])) return res.redirect('/admin/pages');
    const config = builder.cleanConfig(s.kind, req.body, s.config);
    if (req.body.remove_image === 'on') config.image = '';
    if (req.file) config.image = await uploadImage(req.file, 'pages');
    await builder.updateSection(s.id, { config });
    res.redirect('/admin/pages/' + s.page_slug + '?saved=1&edit=' + s.id + '#section-' + s.id);
  } catch (err) { next(err); }
});

// ---------- Call types (what the customer needs help with) ----------
router.get('/call-types', async (req, res, next) => {
  try {
    const cs = await calls.getSettingsSafe();
    let types = [], ready = cs.ready;
    if (ready) { try { types = await calls.listCategories(); } catch (e) { ready = false; } }
    res.send(render('admin/call-types', { types, ready, saved: req.query.saved === '1', currency: cs.s.currency || 'ETB', defaults: cs.s }));
  } catch (err) { next(err); }
});

router.post('/call-types', async (req, res, next) => {
  try {
    if (!String(req.body.title_en || '').trim()) return res.redirect('/admin/call-types');
    await calls.createCategory(req.body);
    res.redirect('/admin/call-types?saved=1');
  } catch (err) { next(err); }
});

router.post('/call-types/:id/update', async (req, res, next) => {
  try {
    await calls.updateCategory(Number(req.params.id), { ...req.body, active: req.body.active === 'on', order: Number(req.body.order) || undefined });
    res.redirect('/admin/call-types?saved=1');
  } catch (err) { next(err); }
});

router.post('/call-types/:id/delete', async (req, res, next) => {
  try {
    await calls.deleteCategory(Number(req.params.id));
    res.redirect('/admin/call-types');
  } catch (err) { next(err); }
});

function callSettingsFromBody(body) {
  const out = {};
  const sw = (k) => { out[k] = body[k] === 'on' ? 'on' : 'off'; };
  ['live_enabled', 'scheduled_enabled', 'channel_phone', 'channel_whatsapp', 'notify_admin', 'notify_telegram', 'notify_email'].forEach(sw);
  const money = (k) => { const n = Number(body[k]); out[k] = Number.isFinite(n) && n >= 0 ? String(n) : calls.DEFAULTS[k]; };
  ['live_price', 'scheduled_price'].forEach(money);
  const int = (k, min, max) => { out[k] = String(calls.clampInt(body[k], min, max, Number(calls.DEFAULTS[k]))); };
  int('live_minutes', 1, 120); int('live_window_min', 5, 1440); int('slot_minutes', 10, 240);
  int('min_notice_hours', 0, 168); int('max_days_ahead', 1, 60);
  const text = (k, max) => { out[k] = String(body[k] || '').trim().slice(0, max); };
  text('call_phone', 40); text('call_whatsapp', 40); text('telegram_chat_id', 40); text('notify_email_to', 160);
  out.currency = (String(body.currency || 'ETB').trim().toUpperCase().slice(0, 5)) || 'ETB';
  calls.DAYS.forEach(d => {
    out[d.key + '_on'] = body[d.key + '_on'] === 'on' ? 'on' : 'off';
    ['start', 'end'].forEach(w => {
      const v = String(body[d.key + '_' + w] || '').trim();
      out[d.key + '_' + w] = calls.parseHM(v) !== null ? v : calls.DEFAULTS[d.key + '_' + w];
    });
  });
  return out;
}

async function renderCallSettings(res, { saved, msg }) {
  const cs = await calls.getSettingsSafe();
  res.send(render('admin/call-settings', {
    s: cs.s, days: calls.DAYS, ready: cs.ready, saved: !!saved, msg: msg || '',
    tg: !!process.env.TELEGRAM_BOT_TOKEN, mail: !!process.env.RESEND_API_KEY
  }));
}

router.get('/call-settings', async (req, res, next) => {
  try { await renderCallSettings(res, { saved: req.query.saved === '1' }); } catch (err) { next(err); }
});

router.post('/call-settings', async (req, res, next) => {
  try {
    await calls.saveSettings(callSettingsFromBody(req.body));
    res.redirect('/admin/call-settings?saved=1');
  } catch (err) { next(err); }
});

router.post('/call-settings/test', async (req, res, next) => {
  try {
    const map = callSettingsFromBody(req.body);
    await calls.saveSettings(map);
    const s = { ...calls.DEFAULTS, ...map };
    const r = await notify.notifyAdmin(s, 'Norden test notification', 'This is a test from Admin > Call Settings. If you can read this, notifications work.');
    const line = (name, v) => `${name}: ${v === 'off' ? 'switched off' : v}`;
    await renderCallSettings(res, { saved: true, msg: line('Telegram', r.telegram) + '\n' + line('Email', r.email) });
  } catch (err) { next(err); }
});

module.exports = router;
