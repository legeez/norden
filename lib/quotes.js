// Quote requests sent from the website form (Admin -> Quote Requests).
const { getClient } = require('./supabaseClient');

const STATUSES = ['new', 'contacted', 'won', 'closed'];

async function create(row) {
  const { data, error } = await getClient().from('quote_requests').insert([row]).select().single();
  if (error) throw error;
  return data;
}

// How many requests this phone number sent in the last hour (to stop repeated spam).
async function recentCount(phone) {
  try {
    const since = new Date(Date.now() - 3600 * 1000).toISOString();
    const { data, error } = await getClient().from('quote_requests').select('id').eq('phone', phone).gte('created_at', since);
    if (error) throw error;
    return (data || []).length;
  } catch (e) { return 0; }
}

async function list({ showAll = false } = {}) {
  let q = getClient().from('quote_requests').select('*').order('created_at', { ascending: false }).limit(300);
  if (!showAll) q = q.in('status', ['new', 'contacted']);
  const { data, error } = await q;
  if (error) throw error;
  return data || [];
}

async function update(id, status, note) {
  const payload = { admin_note: String(note || '').slice(0, 400) };
  if (STATUSES.includes(status)) payload.status = status;
  const { error } = await getClient().from('quote_requests').update(payload).eq('id', id);
  if (error) throw error;
}

async function countNewSafe() {
  try {
    const { count, error } = await getClient().from('quote_requests').select('id', { count: 'exact', head: true }).eq('status', 'new');
    if (error) throw error;
    return count || 0;
  } catch (e) { return 0; }
}

module.exports = { STATUSES, create, recentCount, list, update, countNewSafe };
