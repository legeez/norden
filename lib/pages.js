// Page builder: which sections each page has, in which order (Admin -> Pages).
// "home" is the home page and always exists. Pages you create get their own address
// (/p/<slug>). Until the home page is customised it shows the built-in order, so the site
// never depends on the database being set up.
const { getClient } = require('./supabaseClient');
const { slugify } = require('./seo');
const { cleanUrl } = require('./menu');

// Sections that already exist on the home page. Their content is edited in the admin
// area named in `edit`; here you only choose whether they appear and in which order.
const BUILTIN = {
  hero: { name: 'Hero banner', anchor: '', edit: '/admin/content', editLabel: 'Site Content', editable: true, homeOnly: true, about: 'The big headline at the top, with the sample BOQ card.' },
  strip: { name: 'Scrolling services strip', anchor: '', edit: '', editLabel: '', homeOnly: true, about: 'The moving line of services under the hero banner.' },
  about: { name: 'About the company', anchor: 'about', edit: '/admin/content', editLabel: 'Site Content', about: 'Company profile, photo and key facts.' },
  services: { name: 'Services & prices', anchor: 'services', edit: '/admin/services', editLabel: 'Services & Prices', about: 'Your service cards with prices and Buy buttons.' },
  call: { name: 'Book a call', anchor: 'call', edit: '/admin/call-types', editLabel: 'Call Types', about: 'Call types with prices and the Book a call button.' },
  products: { name: 'Templates & downloads', anchor: 'templates', edit: '/admin/products', editLabel: 'Products & Files', about: 'Your downloadable Excel, Word and PDF files.' },
  process: { name: 'How we work', anchor: 'process', edit: '/admin/blocks/process', editLabel: 'Page Sections', about: 'The step-by-step process.' },
  why: { name: 'Why choose us', anchor: 'why', edit: '/admin/blocks/why_us', editLabel: 'Page Sections', about: 'Your strengths and numbers.' },
  projects: { name: 'Recent projects', anchor: 'projects', edit: '/admin/gallery', editLabel: 'Project Gallery', about: 'Photos of your projects.' },
  quote: { name: 'Request a quote form', anchor: 'quote', edit: '/admin/quotes', editLabel: 'Quote Requests', about: 'A form where visitors describe their project and ask for a price.' },
  contact: { name: 'Contact', anchor: 'contact', edit: '/admin/content', editLabel: 'Site Content', about: 'Phone, email, office and the contact buttons.' }
};
// Pages every menu link opens (Company, Services, ...). They are built from the same sections as the
// home page, so a section can be removed from the home page and still live on its own page.
const SYSTEM_PAGES = {
  company: { title_en: 'Company', title_am: 'ኩባንያ', sections: ['about', 'why'],
    desc_en: 'Company profile of Norden Trading Plc: who we are, our experience in bills of quantities, cost estimation and contractor payments in Addis Ababa.',
    desc_am: 'የኖርደን ትሬዲንግ ኩባንያ መገለጫ፤ እኛ ማን እንደሆንን፣ በአዲስ አበባ በBOQ፣ በወጪ ግምት እና በተቋራጭ ክፍያ ያለን ልምድ።' },
  services: { title_en: 'Services', title_am: 'አገልግሎቶች', sections: ['services'],
    desc_en: 'Construction cost services in Addis Ababa: bill of quantities, quantity take-off, cost estimation, bid preparation and contractor payment processing.',
    desc_am: 'በአዲስ አበባ የግንባታ ወጪ አገልግሎቶች፦ BOQ፣ የመጠን ልኬት፣ የወጪ ግምት፣ የጨረታ ዝግጅት እና የተቋራጭ ክፍያ።' },
  process: { title_en: 'How we work', title_am: 'የስራ ሂደት', sections: ['process'],
    desc_en: 'How we work: from your first call to the signed document, step by step.',
    desc_am: 'እንዴት እንደምንሰራ፦ ከመጀመሪያ ጥሪ እስከ ፊርማ ደረጃ በደረጃ።' },
  projects: { title_en: 'Projects', title_am: 'ፕሮጀክቶች', sections: ['projects'],
    desc_en: 'Recent projects by Norden Trading Plc in Addis Ababa.',
    desc_am: 'የኖርደን ትሬዲንግ የቅርብ ጊዜ ፕሮጀክቶች በአዲስ አበባ።' },
  quote: { title_en: 'Request a quote', title_am: 'ዋጋ ይጠይቁ', sections: ['quote'],
    desc_en: 'Request a free quote for bills of quantities, cost estimation, bid preparation or contractor payment processing in Addis Ababa.',
    desc_am: 'ለBOQ፣ ለወጪ ግምት፣ ለጨረታ ዝግጅት ወይም ለተቋራጭ ክፍያ በአዲስ አበባ ነጻ ዋጋ ይጠይቁ።' },
  contact: { title_en: 'Contact', title_am: 'ያግኙን', sections: ['contact'],
    desc_en: 'Contact Norden Trading Plc in Addis Ababa by phone, WhatsApp or email.',
    desc_am: 'ኖርደን ትሬዲንግን በአዲስ አበባ በስልክ፣ በዋትስአፕ ወይም በኢሜይል ያግኙ።' }
};
const HOME_ORDER = ['hero', 'strip', 'about', 'services', 'call', 'products', 'process', 'why', 'projects', 'contact'];

// Sections you write yourself. `fields` drives both the admin form and the saving rules.
const L = (k, label, type, max) => ({ k, label, type: type || 'text', lang: true, max: max || 160 });
function cardFields(n, count) {
  const out = [];
  for (let i = 1; i <= count; i++) out.push(L(`${n}${i}_title`, `Card ${i} title`), L(`${n}${i}_body`, `Card ${i} text`, 'textarea', 400), { k: `${n}${i}_url`, label: `Card ${i} link (optional)`, type: 'url' });
  return out;
}
function faqFields(count) {
  const out = [];
  for (let i = 1; i <= count; i++) out.push(L(`q${i}`, `Question ${i}`), L(`a${i}`, `Answer ${i}`, 'textarea', 1200));
  return out;
}
const KINDS = {
  text: {
    name: 'Text block', about: 'A heading and paragraphs of text.',
    fields: [L('title', 'Heading'), L('body', 'Text (separate paragraphs with an empty line)', 'textarea', 6000), { k: 'align', label: 'Alignment', type: 'select', options: ['left', 'center'], def: 'left' }],
    sample: { title_en: 'Your heading', title_am: '', body_en: 'Write your text here.', body_am: '', align: 'left' }
  },
  image_text: {
    name: 'Image and text', about: 'A photo next to a heading, text and an optional button.',
    fields: [L('title', 'Heading'), L('body', 'Text', 'textarea', 4000), { k: 'image', label: 'Image', type: 'image' }, L('image_alt', 'Image description for Google'),
      { k: 'side', label: 'Image position', type: 'select', options: ['left', 'right'], def: 'right' }, L('btn_label', 'Button text'), { k: 'btn_url', label: 'Button link', type: 'url' }],
    sample: { title_en: 'Your heading', title_am: '', body_en: 'Write your text here.', body_am: '', image: '', side: 'right' }
  },
  cards: {
    name: 'Cards', about: 'A row of up to 6 cards, each with a title, text and optional link.',
    fields: [L('title', 'Heading'), L('intro', 'Short intro', 'textarea', 400)].concat(cardFields('c', 6)),
    sample: { title_en: 'What we offer', title_am: '', c1_title_en: 'First card', c1_body_en: 'Short text.', c2_title_en: 'Second card', c2_body_en: 'Short text.', c3_title_en: 'Third card', c3_body_en: 'Short text.' }
  },
  cta: {
    name: 'Call to action banner', about: 'A coloured banner with a message and one button.',
    fields: [L('title', 'Heading'), L('body', 'Text', 'textarea', 400), L('btn_label', 'Button text'), { k: 'btn_url', label: 'Button link', type: 'url' },
      { k: 'style', label: 'Colour', type: 'select', options: ['peach', 'dark', 'orange'], def: 'peach' }],
    sample: { title_en: 'Ready to start?', title_am: '', body_en: 'Tell us about your project.', body_am: '', btn_label_en: 'Contact us', btn_label_am: '', btn_url: '/#contact', style: 'peach' }
  },
  faq: {
    name: 'Questions and answers', about: 'A list of up to 8 common questions with answers.',
    fields: [L('title', 'Heading')].concat(faqFields(8)),
    sample: { title_en: 'Frequently asked questions', title_am: '', q1_en: 'Your first question?', a1_en: 'Your answer.', q2_en: 'Your second question?', a2_en: 'Your answer.' }
  }
};

// Built-in sections whose look can be edited right here in the page builder.
const EDITABLE = {
  hero: {
    name: 'Hero banner', about: 'The big heading at the top of the home page.',
    fields: [
      L('eyebrow', 'Small line above the heading'),
      L('title', 'Heading', 'textarea', 200),
      L('subtitle', 'Text under the heading', 'textarea', 400),
      L('btn1_label', 'First button text'), { k: 'btn1_url', label: 'First button link', type: 'url' },
      L('btn2_label', 'Second button text'), { k: 'btn2_url', label: 'Second button link', type: 'url' },
      { k: 'visual', label: 'What to show on the right', type: 'select', options: ['boq', 'image', 'none'], def: 'boq', labels: { boq: 'The sample BOQ card', image: 'My own picture', none: 'Nothing (text only)' } },
      { k: 'image', label: 'Your picture', type: 'image' }, L('image_alt', 'Picture description for Google')
    ]
  }
};
// What the hero shows until you change it here: the texts from Site Content.
function heroDefaults(content) {
  const g = (k, l) => (content && content[k] && content[k][l]) || '';
  return {
    eyebrow_en: g('hero_eyebrow', 'en'), eyebrow_am: g('hero_eyebrow', 'am'),
    title_en: g('hero_title', 'en'), title_am: g('hero_title', 'am'),
    subtitle_en: g('hero_subtitle', 'en'), subtitle_am: g('hero_subtitle', 'am'),
    btn1_label_en: 'Get a Free Estimate', btn1_label_am: 'ነጻ ግምት ያግኙ', btn1_url: '/quote',
    btn2_label_en: 'Download Templates', btn2_label_am: 'ቅጾችን ያውርዱ', btn2_url: '/products',
    visual: 'boq'
  };
}

function allFieldNames(kind) {
  const names = [];
  (KINDS[kind] ? KINDS[kind].fields : []).forEach(f => { if (f.lang) names.push(f.k + '_en', f.k + '_am'); else names.push(f.k); });
  return names;
}

// Turns the admin form into a safe config object.
function cleanConfig(kind, body, previous) {
  const def = KINDS[kind] || EDITABLE[kind];
  const out = {};
  if (!def) return out;
  def.fields.forEach(f => {
    const names = f.lang ? [f.k + '_en', f.k + '_am'] : [f.k];
    names.forEach(n => {
      const raw = body[n];
      if (f.type === 'image') { out[n] = (previous && previous[n]) || ''; return; } // set by upload only
      if (raw === undefined) { out[n] = (previous && previous[n]) || ''; return; }
      let v = String(raw).trim();
      if (f.type === 'url') v = v ? cleanUrl(v) : '';
      else if (f.type === 'select') v = (f.options || []).includes(v) ? v : (f.def || f.options[0]);
      else v = v.slice(0, f.max || 160);
      out[n] = v;
    });
  });
  return out;
}

// ---------- links (same rules as the menu) ----------
function resolveHref(u, lang) {
  const v = String(u || '');
  const prefix = lang === 'am' ? '/am' : '';
  if (!v) return '';
  if (/^(https?:|mailto:|tel:)/i.test(v)) return v;
  if (v === '/') return lang === 'am' ? '/am' : '/';
  if (v.indexOf('/#') === 0) return (lang === 'am' ? '/am' : '/') + v.slice(1);
  return prefix + v;
}
// Adds `<key>_href` next to every link field so the templates print ready-made addresses.
function decorate(sections, lang) {
  return sections.map(s => {
    const config = { ...(s.config || {}) };
    Object.keys(config).forEach(k => { if (/(^|_)url$/.test(k)) config[k + '_href'] = resolveHref(config[k], lang); });
    return { ...s, config, anchor: s.kind in BUILTIN ? BUILTIN[s.kind].anchor : 's-' + s.id };
  });
}

// ---------- sections ----------
async function listSections(slug) {
  const { data, error } = await getClient().from('page_sections').select('*').eq('page_slug', slug).order('order_num', { ascending: true });
  if (error) throw error;
  return (data || []).map(r => ({ ...r, config: r.config || {} }));
}

function systemDefault(slug) {
  return (SYSTEM_PAGES[slug] ? SYSTEM_PAGES[slug].sections : []).map((kind, i) => ({ id: 'b-' + slug + '-' + kind, page_slug: slug, kind, config: {}, visible: true, order_num: i + 1 }));
}
function defaultHome() {
  return HOME_ORDER.map((kind, i) => ({ id: 'b-' + kind, page_slug: 'home', kind, config: {}, visible: true, order_num: i + 1 }));
}

// What visitors see. The home page falls back to the built-in order.
async function publicSections(slug) {
  try {
    const rows = await listSections(slug);
    if (!rows.length) return slug === 'home' ? defaultHome() : systemDefault(slug);
    return rows.filter(r => r.visible && (BUILTIN[r.kind] || KINDS[r.kind]));
  } catch (e) {
    return slug === 'home' ? defaultHome() : systemDefault(slug);
  }
}

// First time the admin opens the home page builder: store the built-in order.
async function ensureHome() {
  const rows = await listSections('home');
  if (rows.length) return rows;
  const { error } = await getClient().from('page_sections').insert(defaultHome().map(({ id, ...r }) => r));
  if (error) throw error;
  return listSections('home');
}

// First time the admin opens one of the menu pages: store its built-in sections and title.
async function ensureSystemPage(slug) {
  const def = SYSTEM_PAGES[slug];
  if (!def) throw new Error('unknown page');
  const rows = await listSections(slug);
  if (!rows.length) {
    const { error } = await getClient().from('page_sections').insert(systemDefault(slug).map(({ id, ...r }) => r));
    if (error) throw error;
  }
  const existing = await getPage(slug);
  if (!existing) {
    const { error } = await getClient().from('pages').insert([{ slug, title_en: def.title_en, title_am: def.title_am, active: true }]);
    if (error) throw error;
  }
  return listSections(slug);
}

async function addSection(slug, kind, config) {
  if (!BUILTIN[kind] && !KINDS[kind]) throw new Error('unknown section type');
  const existing = await listSections(slug);
  const { data, error } = await getClient().from('page_sections').insert([{
    page_slug: slug, kind, config: config || (KINDS[kind] ? KINDS[kind].sample : {}), visible: true, order_num: existing.length + 1
  }]).select().single();
  if (error) throw error;
  return data.id;
}
async function getSection(id) {
  const { data, error } = await getClient().from('page_sections').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? { ...data, config: data.config || {} } : null;
}
async function updateSection(id, patch) {
  const { error } = await getClient().from('page_sections').update(patch).eq('id', id);
  if (error) throw error;
}
async function deleteSection(id) {
  const { error } = await getClient().from('page_sections').delete().eq('id', id);
  if (error) throw error;
}
async function reorderSections(ids) {
  await Promise.all(ids.map((id, i) => getClient().from('page_sections').update({ order_num: i + 1 }).eq('id', id)));
}

// ---------- pages you create ----------
async function listPages() {
  const { data, error } = await getClient().from('pages').select('*').order('created_at', { ascending: true });
  if (error) throw error;
  return data || [];
}
async function listPagesSafe() { try { return await listPages(); } catch (e) { return []; } }
async function getPage(slug) {
  const { data, error } = await getClient().from('pages').select('*').eq('slug', slug).maybeSingle();
  if (error) throw error;
  return data;
}
function pageRow(f) {
  const cut = (k, n) => String(f[k] || '').trim().slice(0, n);
  return { title_en: cut('title_en', 120) || 'New page', title_am: cut('title_am', 120), seo_title_en: cut('seo_title_en', 120), seo_title_am: cut('seo_title_am', 120), seo_desc_en: cut('seo_desc_en', 320), seo_desc_am: cut('seo_desc_am', 320) };
}
const RESERVED = ['home', 'quote', 'company', 'process', 'projects', 'contact', 'products', 'services', 'call', 'am', 'admin', 'checkout', 'download', 'chapa', 'p', 'sitemap', 'robots'];
async function createPage(f) {
  const row = pageRow(f);
  let slug = slugify(f.slug) || slugify(row.title_en) || 'page';
  if (RESERVED.includes(slug)) slug += '-page';
  const existing = await listPages();
  if (existing.some(p => p.slug === slug)) slug = `${slug}-${existing.length + 1}`;
  const { error } = await getClient().from('pages').insert([{ ...row, slug, active: true }]);
  if (error) throw error;
  return slug;
}
async function updatePage(slug, f) {
  if (SYSTEM_PAGES[slug]) await ensureSystemPage(slug);
  const { error } = await getClient().from('pages').update({ ...pageRow(f), active: SYSTEM_PAGES[slug] ? true : !!f.active }).eq('slug', slug);
  if (error) throw error;
}
// The page a visitor asked for: a page you created, or one of the menu pages (with its
// built-in title until you change it).
async function getPageOrSystem(slug) {
  const row = await getPage(slug).catch(() => null);
  if (row) return row;
  const def = SYSTEM_PAGES[slug];
  return def ? { slug, title_en: def.title_en, title_am: def.title_am, seo_title_en: '', seo_title_am: '', seo_desc_en: '', seo_desc_am: '', active: true, system: true } : null;
}
async function deletePage(slug) {
  await getClient().from('page_sections').delete().eq('page_slug', slug);
  const { error } = await getClient().from('pages').delete().eq('slug', slug);
  if (error) throw error;
}

module.exports = {
  SYSTEM_PAGES, systemDefault, ensureSystemPage, getPageOrSystem, BUILTIN, KINDS, EDITABLE, heroDefaults, HOME_ORDER, RESERVED, allFieldNames, cleanConfig, resolveHref, decorate,
  listSections, publicSections, ensureHome, addSection, getSection, updateSection, deleteSection, reorderSections,
  listPages, listPagesSafe, getPage, createPage, updatePage, deletePage
};
