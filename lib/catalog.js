// Product categories (Admin -> Product Categories). The four below are used until the
// categories are stored in the database, so the site never depends on it being set up.
const { getClient } = require('./supabaseClient');
const { slugify } = require('./seo');

const CATEGORIES = [
  { key: 'boq',            en: 'BOQ Templates',          am: 'የመጠን ዝርዝር (BOQ) ቅጾች',   blurb_en: 'Bill of Quantities formats in Excel, ready to fill in.',            blurb_am: 'ለመሙላት ዝግጁ የሆኑ የExcel የመጠን ዝርዝር ቅጾች።' },
  { key: 'cost_breakdown', en: 'Cost Breakdown Sheets',  am: 'የወጪ ትንተና ሉሆች',          blurb_en: 'Unit rate analysis and cost build-up workbooks in Excel.',          blurb_am: 'የዋጋ ትንተና እና የወጪ ስሌት የExcel ሰነዶች።' },
  { key: 'agreement',      en: 'Agreements & Contracts', am: 'ስምምነቶች እና ውሎች',        blurb_en: 'Editable Word agreements for construction work and supply.',        blurb_am: 'ለግንባታ ስራ እና አቅርቦት የሚሆኑ ሊስተካከሉ የሚችሉ የWord ስምምነቶች።' },
  { key: 'other',          en: 'Other Documents',        am: 'ሌሎች ሰነዶች',              blurb_en: 'Other construction documents and forms.',                           blurb_am: 'ሌሎች የግንባታ ሰነዶች እና ቅጾች።' }
];

function fromRow(r) {
  return { id: r.id, key: r.key, en: r.name_en, am: r.name_am || r.name_en, blurb_en: r.blurb_en || '', blurb_am: r.blurb_am || r.blurb_en || '' };
}

let cache = { at: 0, list: null };
const TTL_MS = 30000;
function invalidate() { cache = { at: 0, list: null }; }

async function readRows() {
  const { data, error } = await getClient().from('product_categories').select('*').order('order_num', { ascending: true });
  if (error) throw error;
  return data || [];
}

// What the public site and the product form use, in the order you set.
async function loadCategories() {
  if (cache.list && Date.now() - cache.at < TTL_MS) return cache.list;
  let list = CATEGORIES;
  try { const rows = await readRows(); if (rows.length) list = rows.map(fromRow); } catch (e) { /* not set up yet */ }
  cache = { at: Date.now(), list };
  return list;
}

// A product whose category was deleted is shown under "Other documents" (or the last category).
function categoryOf(list, key) {
  return list.find(c => c.key === key) || list.find(c => c.key === 'other') || list[list.length - 1] || CATEGORIES[3];
}
function category(key) { return categoryOf(CATEGORIES, key); }

// ---------- admin ----------
async function listForAdmin() {
  try { return { ready: true, rows: await readRows() }; } catch (e) { return { ready: false, rows: [] }; }
}
async function seedDefaults() {
  const rows = CATEGORIES.map((c, i) => ({ key: c.key, name_en: c.en, name_am: c.am, blurb_en: c.blurb_en, blurb_am: c.blurb_am, order_num: i + 1 }));
  const { error } = await getClient().from('product_categories').insert(rows);
  if (error) throw error;
  invalidate();
}
function rowFrom(f) {
  const cut = (k, n) => String(f[k] || '').trim().slice(0, n);
  return { name_en: cut('name_en', 80) || 'New category', name_am: cut('name_am', 80), blurb_en: cut('blurb_en', 240), blurb_am: cut('blurb_am', 240) };
}
async function add(f) {
  const rows = await readRows();
  const base = slugify(String(f.name_en || '')).replace(/-/g, '_') || 'category';
  let key = base, n = 2;
  while (rows.some(r => r.key === key)) key = `${base}_${n++}`;
  const { error } = await getClient().from('product_categories').insert([{ ...rowFrom(f), key, order_num: rows.length + 1 }]);
  if (error) throw error;
  invalidate();
}
async function update(id, f) {
  const { error } = await getClient().from('product_categories').update(rowFrom(f)).eq('id', id);
  if (error) throw error;
  invalidate();
}
// Products in a deleted category move to "other" (which can not be deleted).
async function remove(id) {
  const { data } = await getClient().from('product_categories').select('*').eq('id', id).maybeSingle();
  if (!data || data.key === 'other') return false;
  await getClient().from('products').update({ category: 'other' }).eq('category', data.key);
  const { error } = await getClient().from('product_categories').delete().eq('id', id);
  if (error) throw error;
  invalidate();
  return true;
}
async function reorder(ids) {
  await Promise.all(ids.map((id, i) => getClient().from('product_categories').update({ order_num: i + 1 }).eq('id', id)));
  invalidate();
}

module.exports = { CATEGORIES, category, categoryOf, loadCategories, listForAdmin, seedDefaults, add, update, remove, reorder, invalidate };
