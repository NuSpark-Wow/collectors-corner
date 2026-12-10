// The Collector's Corner — "See the Real One" photo gallery, shown inside the tool so visitors stay on the site.
// Uses Serper image search (the same service as the AI Library). Needs: SERPER_API_KEY in Vercel.
// Every photo shows where it came from, with a link back to that page. Results are saved for 30 days
// (when the learnwow-usage Upstash database is connected), so each item is only searched once.
// Characters owned by companies (Thomas, Disney, Marvel and the like) are never shown, same rule as the rest of the tool.

const { originOk, kvGet, kvSet, overLimit } = require('./_shared');

const DAYS30 = 60 * 60 * 24 * 30;
const BLOCK = /(thomas the tank|thomas & friends|thomas and friends|thomas wooden|disney|mickey|minnie|marvel|superman|batman|spider-?man|wonder woman|pokemon|pokémon|pikachu|star wars|hello kitty|snoopy|peanuts|looney|bugs bunny|sesame|muppet|transformers|comic book cover|action comics|amazing fantasy)/i;
const THOMAS = /\bthomas\b/i, TRAINISH = /(train|engine|railway|tank|locomotive)/i;
const JUNK = /(pinterest|etsy\.com\/listing.*digital|clipart|vector|cartoon|drawing|illustration|svg|logo|meme|shutterstock|istockphoto|gettyimages|alamy|dreamstime|depositphotos|123rf)/i;

const clean = s => String(s || '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const https = u => /^https:\/\//i.test(String(u || ''));

module.exports = async (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  const item = clean((req.query && req.query.item) || '').slice(0, 100);
  const shelf = clean((req.query && req.query.shelf) || '').slice(0, 60);
  if (!item) return res.status(400).json({ error: 'No item' });
  if (BLOCK.test(item) || (THOMAS.test(item) && TRAINISH.test(item))) return res.status(200).json({ found: false, blocked: true });
  if (!process.env.SERPER_API_KEY) return res.status(200).json({ found: false, reason: 'no_key' });

  const key = 'cc:gal:v1:' + (item + '|' + shelf).toLowerCase();
  const saved = await kvGet(key);
  if (saved) return res.status(200).json(saved);
  if (await overLimit(req, 'gallery')) return res.status(429).json({ error: 'slow_down' });

  // The shelf name helps ("Model Trains" + "Lionel 2333") but isn't added when the item already says it all
  const q = (item + (shelf && !item.toLowerCase().includes(shelf.toLowerCase().split(' ')[0]) ? ' ' + shelf : '')).slice(0, 140);
  try {
    const r = await fetch('https://google.serper.dev/images', {
      method: 'POST',
      headers: { 'X-API-KEY': process.env.SERPER_API_KEY, 'Content-Type': 'application/json' },
      body: JSON.stringify({ q, num: 20, safe: 'active' }),
      signal: AbortSignal.timeout(9000)
    });
    if (!r.ok) return res.status(200).json({ found: false, reason: 'search_' + r.status });
    const d = await r.json();
    const seen = new Set();
    const images = (d.images || [])
      .filter(x => https(x.thumbnailUrl) && https(x.imageUrl) && https(x.link))
      .filter(x => !JUNK.test((x.title || '') + ' ' + (x.link || '') + ' ' + (x.imageUrl || '')))
      .filter(x => !BLOCK.test(x.title || ''))
      .filter(x => { const h = host(x.link); if (seen.has(h)) return false; seen.add(h); return true; }) // one photo per website, for variety
      .slice(0, 8)
      .map(x => ({
        thumb: x.thumbnailUrl,
        full: x.imageUrl,
        title: clean(x.title).slice(0, 120),
        source: clean(x.source || x.domain || host(x.link)).slice(0, 60),
        link: x.link
      }));
    const out = { found: images.length > 0, images };
    if (images.length) await kvSet(key, out, DAYS30);
    return res.status(200).json(out);
  } catch (e) {
    return res.status(200).json({ found: false, reason: 'error' });
  }
};
