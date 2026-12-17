// Quote request form: POST /quote/submit and the thank-you page. The form itself is the
// "Request a quote" section, shown on the /quote page (and on any page you add it to).
const express = require('express');
const router = express.Router();
const store = require('../lib/store');
const quotes = require('../lib/quotes');
const calls = require('../lib/calls');
const notify = require('../lib/notify');
const seo = require('../lib/seo');
const builder = require('../lib/pages');
const { render } = require('../lib/render');

router.use(['/quote/submit', '/quote/thanks', '/am/quote/thanks'], (req, res, next) => {
  res.set('X-Robots-Tag', 'noindex, nofollow');
  res.set('Cache-Control', 'no-store');
  next();
});

function digits(s) { return String(s || '').replace(/\D/g, ''); }

router.post('/quote/submit', async (req, res, next) => {
  try {
    const b = req.body || {};
    const lang = b.lang === 'am' ? 'am' : 'en';
    const prefix = lang === 'am' ? '/am' : '';
    const back = (code) => res.redirect(`${prefix}/quote?error=${code}#quote-form`);

    // Bots fill in the hidden field or send the form instantly. Pretend it worked.
    const age = Date.now() - Number(b.t || 0);
    if (b.website || (Number.isFinite(age) && age >= 0 && age < 2500)) return res.redirect(`${prefix}/quote/thanks`);

    const name = String(b.name || '').trim().slice(0, 80);
    const phone = String(b.phone || '').trim().slice(0, 25);
    const email = String(b.email || '').trim().slice(0, 120);
    const message = String(b.message || '').trim().slice(0, 2000);
    const service = String(b.service || '').trim().slice(0, 120);
    const pref = ['phone', 'whatsapp', 'email'].includes(b.contact_pref) ? b.contact_pref : 'phone';

    if (name.length < 2 || !phone || !message) return back('missing');
    if (digits(phone).length < 7 || digits(phone).length > 15) return back('phone');
    if (email && !/^\S+@\S+\.\S+$/.test(email)) return back('email');
    if (pref === 'email' && !email) return back('email');
    if (message.length < 10) return back('short');
    if (await quotes.recentCount(phone) >= 3) return back('many');

    const cs = await calls.getSettingsSafe();
    let saved = null;
    try { saved = await quotes.create({ name, phone, email, service, contact_pref: pref, message, lang }); }
    catch (err) { console.error('Quote not saved (run migrations/007_quote_requests.sql):', err.message || err); }

    const base = (process.env.APP_BASE_URL && !/localhost|127\.0\.0\.1/i.test(process.env.APP_BASE_URL)) ? process.env.APP_BASE_URL.replace(/\/+$/, '') : `https://${req.get('host')}`;
    const text = [
      `Name: ${name}`, `Phone: ${phone}`, email ? `Email: ${email}` : '', `Prefers: ${pref}`,
      service ? `Service: ${service}` : '', '', message, '',
      saved ? `Admin: ${base}/admin/quotes` : 'NOT SAVED in the admin list yet: run migrations/007_quote_requests.sql'
    ].filter((x, i, a) => x !== '' || a[i - 1] !== '').join('\n');
    const sent = await notify.notifyAdmin(cs.s, 'New quote request', text).catch(() => ({ telegram: 'failed', email: 'failed' }));
    const delivered = saved || sent.telegram === 'sent' || sent.email === 'sent';
    if (!delivered) return back('unavailable');
    res.redirect(`${prefix}/quote/thanks${saved ? '?ref=Q-' + saved.id : ''}`);
  } catch (err) { next(err); }
});

async function thanks(req, res, next, lang) {
  try {
    const content = await store.getContent();
    const services = await store.listServices({ activeOnly: true });
    const path = '/quote/thanks';
    const base = seo.baseUrl(req);
    const name = lang === 'am' ? content.company_name.am : content.company_name.en;
    const page = seo.seoFor({ req, lang, path, title: (lang === 'am' ? 'ጥያቄዎ ደርሷል | ' : 'Request received | ') + name, description: '' });
    res.send(render('quote-thanks', {
      lang, prefix: lang === 'am' ? '/am' : '', home: lang === 'am' ? '/am' : '/', enUrl: path, amUrl: '/am' + path, base,
      content, services: services.map(s => ({ ...s, slug: seo.slugify(s.title_en) || String(s.id) })),
      ref: /^Q-\d+$/.test(String(req.query.ref || '')) ? String(req.query.ref) : '', seo: page
    }));
  } catch (err) { next(err); }
}
router.get('/quote/thanks', (req, res, next) => thanks(req, res, next, 'en'));
router.get('/am/quote/thanks', (req, res, next) => thanks(req, res, next, 'am'));

module.exports = router;
