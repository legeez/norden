const express = require('express');
const store = require('../lib/store');
const seo = require('../lib/seo');
const catalog = require('../lib/catalog');
const { render } = require('../lib/render');
const calls = require('../lib/calls');
const builder = require('../lib/pages');

// Helpers ---------------------------------------------------------------

function pick(obj, lang) { return lang === 'am' && obj.am ? obj.am : obj.en; }
function titleOf(row, lang) { return (lang === 'am' && row.title_am) ? row.title_am : row.title_en; }
function descOf(row, lang) { return (lang === 'am' && row.desc_am) ? row.desc_am : row.desc_en; }

// Adds the readable category names the product cards print.
function decorate(products, cats) {
  const list = cats || catalog.CATEGORIES;
  return products.map(p => { const c = catalog.categoryOf(list, p.category); return { ...p, cat_en: c.en, cat_am: c.am }; });
}

function withSlugs(services) {
  return services.map(s => ({ ...s, slug: seo.slugify(s.title_en) || String(s.id) }));
}

// Variables every public page needs (language, links, both language URLs).
function pageContext(req, lang, path) {
  return {
    lang,
    prefix: lang === 'am' ? '/am' : '',
    home: lang === 'am' ? '/am' : '/',
    enUrl: path,
    amUrl: '/am' + (path === '/' ? '' : path),
    base: seo.baseUrl(req)
  };
}

async function notFound(req, res, lang, content) {
  const ctx = pageContext(req, lang, '/');
  let services = [];
  try { services = withSlugs(await store.listServices({ activeOnly: true })); } catch (e) { services = []; }
  res.status(404).send(render('notfound', {
    ...ctx, content, services,
    seo: seo.seoFor({ req, lang, path: '/', title: 'Page not found', description: 'This page does not exist.', noindex: true })
  }));
}

// One router per language: '/' (English) and '/am' (Amharic) share the same code.
function languageRouter(lang) {
  const router = express.Router();
  const isAm = lang === 'am';

  // Everything the built-in sections need. The home page and the pages you build in
  // Admin -> Pages are made from the same sections, so they share one loader.
  async function builderData() {
    const [content, services, aboutFeatures, whyUs, process, gallery, products, callSettings, callCats, categories] = await Promise.all([
      store.getContent(),
      store.listServices({ activeOnly: true }),
      store.listBlocks('about_features'),
      store.listBlocks('why_us'),
      store.listBlocks('process'),
      store.listGallery(),
      store.listProductsSafe({ activeOnly: true }),
      calls.getSettingsSafe(),
      calls.listCategoriesSafe({ activeOnly: true }),
      catalog.loadCategories()
    ]);
    return { content, services, aboutFeatures, whyUs, process, gallery, products, callSettings, callCats, categories };
  }

  // ---------- Home ----------
  router.get('/', async (req, res, next) => {
    try {
      const [data, sectionRows] = await Promise.all([builderData(), builder.publicSections('home')]);
      const { content, services, aboutFeatures, whyUs, process, gallery, products, callSettings, callCats, categories } = data;
      const ctx = pageContext(req, lang, '/');
      const name = pick(content.company_name, lang);
      const title = pick(content.seo_title, lang) ||
        (isAm ? `${name} — የመጠን ዝርዝር (BOQ)፣ የወጪ ግምት እና የጨረታ ዝግጅት | አዲስ አበባ`
              : `BOQ & Cost Estimation in Addis Ababa | ${name}`);
      const description = pick(content.seo_description, lang) ||
        (isAm ? `${name} በአዲስ አበባ — የመጠን ዝርዝር (BOQ) ዝግጅት፣ መጠን ማውጣት፣ የወጪ ግምት፣ የጨረታ ዝግጅት እና የተቋራጭ ክፍያ ሂደት። የBOQ እና የወጪ ትንተና ቅጾችን ያውርዱ።`
              : `Construction company in Addis Ababa: BOQ preparation, quantity take-off, cost estimation and bid preparation. Download BOQ and cost breakdown templates.`);
      const page = seo.seoFor({
        req, lang, path: '/', title, description,
        image: content.about_image && content.about_image.en,
        ld: [
          seo.organizationLd(ctx.base, content, lang, services), seo.websiteLd(ctx.base, content),
          seo.howToLd(ctx.base, lang, process, isAm ? 'ከመጀመሪያ ጥሪ እስከ ፊርማ' : 'How we work: from first call to signed document', description, '/')
        ]
      });
      res.set('Cache-Control', 'public, max-age=120');
      res.send(render('index', {
        ...ctx, content, services: withSlugs(services), aboutFeatures, whyUs, process, gallery,
        products: decorate(products.slice(0, 6), categories), categories, seo: page,
        callInfo: calls.homeSummary(callSettings.s, callSettings.ready, callCats), flash: '',
        sections: builder.decorate(sectionRows, lang)
      }));
    } catch (err) { next(err); }
  });

  // ---------- Pages built in Admin -> Pages ----------
  // Pages you create live at /p/<page>. The menu pages (Company, Services, Process, Projects,
  // Contact) live at /company, /services, ... and are made from the same sections.
  async function renderBuilt(req, res, next, slug, system) {
    try {
      const [data, pageRow, sectionRows] = await Promise.all([
        builderData(), system ? builder.getPageOrSystem(slug) : builder.getPage(slug).catch(() => null), builder.publicSections(slug)
      ]);
      const { content, services, aboutFeatures, whyUs, process, gallery, products, callSettings, callCats, categories } = data;
      if (!pageRow || !pageRow.active) return notFound(req, res, lang, content);
      const path = (system ? '/' : '/p/') + pageRow.slug;
      const ctx = pageContext(req, lang, path);
      const name = pick(content.company_name, lang);
      const ptitle = lang === 'am' && pageRow.title_am ? pageRow.title_am : pageRow.title_en;
      const def = system ? builder.SYSTEM_PAGES[slug] : null;
      const firstText = (sectionRows.map(r => r.config || {}).map(c => c.body_en || c.intro_en || '').find(Boolean)) || '';
      const autoDesc = def ? (lang === 'am' ? def.desc_am : def.desc_en) : (seo.clip(firstText, 155) || `${ptitle} — ${name}`);
      const crumbs = [{ name, url: seo.localizedUrl(ctx.base, lang, '/') }, { name: ptitle, url: seo.localizedUrl(ctx.base, lang, path) }];
      const page = seo.seoFor({
        req, lang, path,
        title: seo.seoText(pageRow, lang, 'title', `${ptitle} | ${name}`),
        description: seo.seoText(pageRow, lang, 'desc', autoDesc),
        ld: [seo.breadcrumbLd(crumbs)]
      });
      res.set('Cache-Control', slug === 'quote' ? 'no-store' : 'public, max-age=120');
      res.send(render('page', {
        flash: slug === 'quote' ? String(req.query.error || '') : '',
        ...ctx, content, services: withSlugs(services), aboutFeatures, whyUs, process, gallery,
        products: decorate(products.slice(0, 6), categories), categories, seo: page, page: pageRow,
        callInfo: calls.homeSummary(callSettings.s, callSettings.ready, callCats),
        sections: builder.decorate(sectionRows, lang)
      }));
    } catch (err) { next(err); }
  }
  router.get('/p/:slug', (req, res, next) => renderBuilt(req, res, next, req.params.slug, false));
  Object.keys(builder.SYSTEM_PAGES).forEach(slug => router.get('/' + slug, (req, res, next) => renderBuilt(req, res, next, slug, true)));

  // ---------- Products list ----------
  router.get('/products', async (req, res, next) => {
    try {
      const [content, products, services] = await Promise.all([
        store.getContent(), store.listProductsSafe({ activeOnly: true }), store.listServices({ activeOnly: true })
      ]);
      const categories = await catalog.loadCategories();
      const ctx = pageContext(req, lang, '/products');
      const name = pick(content.company_name, lang);
      const title = isAm ? `የBOQ፣ የወጪ ትንተና እና ስምምነት ቅጾች ያውርዱ | ${name}`
                         : `Download BOQ, Cost Breakdown & Agreement Templates | ${name}`;
      const description = isAm
        ? 'ለኢትዮጵያ ግንባታ የተዘጋጁ የExcel የመጠን ዝርዝር (BOQ)፣ የወጪ ትንተና ሉሆች እና የWord የግንባታ ስምምነቶች። ከከፈሉ በኋላ ወዲያውኑ ያውርዱ።'
        : 'Excel BOQ templates, cost breakdown and unit rate sheets, and editable Word construction agreements made for Ethiopian projects. Pay securely with Chapa and download instantly.';
      const groups = categories
        .map(c => ({ ...c, items: decorate(products.filter(p => catalog.categoryOf(categories, p.category).key === c.key), categories) }))
        .filter(g => g.items.length);
      const crumbs = [
        { name, url: seo.localizedUrl(ctx.base, lang, '/') },
        { name: isAm ? 'የሰነድ ቅጾች' : 'Templates', url: seo.localizedUrl(ctx.base, lang, '/products') }
      ];
      const page = seo.seoFor({
        req, lang, path: '/products', title, description,
        ld: [
          seo.breadcrumbLd(crumbs),
          {
            '@type': 'ItemList',
            itemListElement: products.map((p, i) => ({
              '@type': 'ListItem', position: i + 1,
              url: seo.localizedUrl(ctx.base, lang, '/products/' + p.slug), name: titleOf(p, lang)
            }))
          }
        ]
      });
      res.set('Cache-Control', 'public, max-age=120');
      res.send(render('products', { ...ctx, content, services: withSlugs(services), groups, hasProducts: products.length > 0, categories, seo: page }));
    } catch (err) { next(err); }
  });

  // ---------- Single product ----------
  router.get('/products/:slug', async (req, res, next) => {
    try {
      const [content, services] = await Promise.all([store.getContent(), store.listServices({ activeOnly: true })]);
      let product = null;
      try { product = await store.getProductBySlug(req.params.slug); } catch (e) { product = null; }
      if (!product || !product.active) return notFound(req, res, lang, content);

      const ctx = pageContext(req, lang, '/products/' + product.slug);
      const name = pick(content.company_name, lang);
      const ptitle = titleOf(product, lang);
      const pdesc = descOf(product, lang);
      const categories = await catalog.loadCategories();
      const cat = catalog.categoryOf(categories, product.category);
      const related = decorate((await store.listProductsSafe({ activeOnly: true })).filter(p => p.id !== product.id).slice(0, 3), categories);
      const crumbs = [
        { name, url: seo.localizedUrl(ctx.base, lang, '/') },
        { name: isAm ? 'የሰነድ ቅጾች' : 'Templates', url: seo.localizedUrl(ctx.base, lang, '/products') },
        { name: ptitle, url: seo.localizedUrl(ctx.base, lang, '/products/' + product.slug) }
      ];
      const page = seo.seoFor({
        req, lang, path: '/products/' + product.slug,
        title: seo.seoText(product, lang, 'title', `${ptitle} — ${isAm ? 'ያውርዱ' : 'Download'} | ${name}`),
        description: seo.seoText(product, lang, 'desc', pdesc || (isAm ? cat.blurb_am : cat.blurb_en)),
        image: product.image, type: 'product',
        ld: [seo.productLd(ctx.base, lang, product, ptitle, pdesc), seo.breadcrumbLd(crumbs)]
      });
      res.set('Cache-Control', 'public, max-age=120');
      res.send(render('product', { ...ctx, content, services: withSlugs(services), product, cat, related, seo: page }));
    } catch (err) { next(err); }
  });

  // ---------- Single service (own landing page) ----------
  router.get('/services/:slug', async (req, res, next) => {
    try {
      const [content, services, process, whyUs, products] = await Promise.all([
        store.getContent(),
        store.listServices({ activeOnly: true }),
        store.listBlocks('process'),
        store.listBlocks('why_us'),
        store.listProductsSafe({ activeOnly: true })
      ]);
      const list = withSlugs(services);
      let service = list.find(s => s.slug === req.params.slug);
      // /services/3 -> redirect to the readable address
      if (!service && /^\d+$/.test(req.params.slug)) {
        const byId = list.find(s => String(s.id) === req.params.slug);
        if (byId) return res.redirect(301, (isAm ? '/am' : '') + '/services/' + byId.slug);
      }
      if (!service) return notFound(req, res, lang, content);

      const ctx = pageContext(req, lang, '/services/' + service.slug);
      const name = pick(content.company_name, lang);
      const stitle = titleOf(service, lang);
      // The meta description comes from the service's own text when you wrote some.
      const sc = service.content || {};
      const detail = (lang === 'am' && sc.details_am) ? sc.details_am : sc.details_en;
      const sdesc = seo.clip(String(detail || '').split(/\n\s*\n/)[0].trim(), 160) || descOf(service, lang);
      const crumbs = [
        { name, url: seo.localizedUrl(ctx.base, lang, '/') },
        { name: isAm ? 'አገልግሎቶች' : 'Services', url: seo.localizedUrl(ctx.base, lang, '/services') },
        { name: stitle, url: seo.localizedUrl(ctx.base, lang, '/services/' + service.slug) }
      ];
      const page = seo.seoFor({
        req, lang, path: '/services/' + service.slug,
        title: seo.seoText(service, lang, 'title', isAm ? `${stitle} በአዲስ አበባ | ${name}` : `${stitle} in Addis Ababa | ${name}`),
        description: seo.seoText(service, lang, 'desc', sdesc),
        ld: [
          seo.serviceLd(ctx.base, lang, service, stitle, sdesc), seo.breadcrumbLd(crumbs),
          seo.howToLd(ctx.base, lang, process, isAm ? `${stitle} እንዴት እንደምንሰራ` : `How we deliver ${stitle}`, sdesc, '/services/' + service.slug)
        ]
      });
      res.set('Cache-Control', 'public, max-age=120');
      res.send(render('service', { ...ctx, content, services: list, service, process, whyUs, products: decorate(products.slice(0, 3), await catalog.loadCategories()), seo: page }));
    } catch (err) { next(err); }
  });

  return router;
}

// ---------- Robots + sitemap (shared, not per language) ----------

const root = express.Router();

root.get('/robots.txt', (req, res) => {
  const base = seo.baseUrl(req);
  res.type('text/plain').send([
    'User-agent: *',
    'Allow: /',
    'Disallow: /admin',
    'Disallow: /checkout',
    'Disallow: /download',
    'Disallow: /chapa',
    'Disallow: /call/book',
    'Disallow: /call/slots',
    'Disallow: /call/return',
    'Disallow: /quote/submit',
    'Disallow: /quote/thanks',
    '',
    `Sitemap: ${base}/sitemap.xml`,
    ''
  ].join('\n'));
});

function xmlEscape(s) {
  return String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

root.get('/sitemap.xml', async (req, res, next) => {
  try {
    const base = seo.baseUrl(req);
    const [services, products, callTypes, gallery, customPages] = await Promise.all([
      store.listServices({ activeOnly: true }),
      store.listProductsSafe({ activeOnly: true }),
      calls.listCategoriesSafe({ activeOnly: true }),
      store.listGallery().catch(() => []),
      builder.listPagesSafe()
    ]);
    const abs = (u) => (/^https?:/i.test(u) ? u : base + (String(u).startsWith('/') ? '' : '/') + u);
    const pages = [
      { path: '/', priority: '1.0', freq: 'weekly', images: gallery.filter(g => g.image).map(g => ({ loc: abs(g.image), title: g.alt_en || g.caption_en || '' })) },
      { path: '/products', priority: '0.9', freq: 'weekly' },
      { path: '/call', priority: '0.8', freq: 'monthly' },
      ...Object.keys(builder.SYSTEM_PAGES).map(s => ({ path: '/' + s, priority: '0.8', freq: 'monthly' })),
      ...customPages.filter(p => p.active && !builder.SYSTEM_PAGES[p.slug]).map(p => ({ path: '/p/' + p.slug, priority: '0.7', freq: 'monthly', lastmod: p.created_at })),
      ...callTypes.map(c => ({ path: '/call/' + (seo.slugify(c.title_en) || c.id), priority: '0.8', freq: 'monthly', lastmod: c.created_at })),
      ...withSlugs(services).map(s => ({ path: '/services/' + s.slug, priority: '0.8', freq: 'monthly' })),
      ...products.map(p => ({ path: '/products/' + p.slug, priority: '0.8', freq: 'monthly', lastmod: p.created_at, images: p.image ? [{ loc: abs(p.image), title: p.image_alt_en || p.title_en }] : [] }))
    ];
    const urlEntry = (lang, p) => {
      const alts = seo.alternates(base, p.path)
        .map(a => `    <xhtml:link rel="alternate" hreflang="${a.hreflang}" href="${xmlEscape(a.href)}"/>`).join('\n');
      const lastmod = p.lastmod ? `\n    <lastmod>${new Date(p.lastmod).toISOString().slice(0, 10)}</lastmod>` : '';
      const imgs = (p.images || []).map(i => `\n    <image:image><image:loc>${xmlEscape(i.loc)}</image:loc>${i.title ? `<image:title>${xmlEscape(i.title)}</image:title>` : ''}</image:image>`).join('');
      return `  <url>\n    <loc>${xmlEscape(seo.localizedUrl(base, lang, p.path))}</loc>${lastmod}\n    <changefreq>${p.freq}</changefreq>\n    <priority>${p.priority}</priority>\n${alts}${imgs}\n  </url>`;
    };
    const body = pages.flatMap(p => [urlEntry('en', p), urlEntry('am', p)]).join('\n');
    res.type('application/xml').set('Cache-Control', 'public, max-age=3600').send(
      `<?xml version="1.0" encoding="UTF-8"?>\n<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9" xmlns:xhtml="http://www.w3.org/1999/xhtml" xmlns:image="http://www.google.com/schemas/sitemap-image/1.1">\n${body}\n</urlset>\n`
    );
  } catch (err) { next(err); }
});

root.use('/am', languageRouter('am'));
root.use('/', languageRouter('en'));

module.exports = root;
module.exports.notFound = notFound;
