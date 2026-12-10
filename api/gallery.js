// The Collector's Corner — "See the Real One" photo gallery, shown inside the tool so visitors stay on the site.
// Uses Brave image search. Needs: BRAVE_API_KEY in Vercel (same key as the See the Real Thing widget).
// Brave's terms don't allow storing results, so nothing here is saved: every gallery is a live search.
// Every photo shows where it came from, with a link back to that page.
// Characters owned by companies (Thomas, Disney, Marvel and the like) are never shown, same rule as the rest of the tool.

const { originOk, overLimit } = require('./_shared');

const BLOCK = /(thomas the tank|thomas & friends|thomas and friends|thomas wooden|disney|mickey|minnie|marvel|superman|batman|spider-?man|wonder woman|pokemon|pokémon|pikachu|star wars|hello kitty|snoopy|peanuts|looney|bugs bunny|sesame|muppet|transformers|comic book cover|action comics|amazing fantasy)/i;
const THOMAS = /\bthomas\b/i, TRAINISH = /(train|engine|railway|tank|locomotive)/i;
const JUNK = /(pinterest|clipart|vector|cartoon|drawing|illustration|svg|logo|meme|shutterstock|istockphoto|gettyimages|alamy|dreamstime|depositphotos|123rf)/i;

const clean = s => String(s || '').replace(/<[^>]*>/g, '').replace(/[<>]/g, '').replace(/\s+/g, ' ').trim();
const host = u => { try { return new URL(u).hostname.replace(/^www\./, ''); } catch (e) { return ''; } };
const https = u => /^https:\/\//i.test(String(u || ''));

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  const item = clean((req.query && req.query.item) || '').slice(0, 100);
  const shelf = clean((req.query && req.query.shelf) || '').slice(0, 60);
  if (!item) return res.status(400).json({ error: 'No item' });
  if (BLOCK.test(item) || (THOMAS.test(item) && TRAINISH.test(item))) return res.status(200).json({ found: false, blocked: true });
  if (!process.env.BRAVE_API_KEY) return res.status(200).json({ found: false, reason: 'no_key' });
  if (await overLimit(req, 'gallery')) return res.status(429).json({ error: 'slow_down' });

  // The shelf name helps ("Model Trains" + "Lionel 2333") but isn't added when the item already says it all
  const q = (item + (shelf && !item.toLowerCase().includes(shelf.toLowerCase().split(' ')[0]) ? ' ' + shelf : '')).slice(0, 140);
  try {
    const r = await fetch('https://api.search.brave.com/res/v1/images/search?count=40&safesearch=strict&q=' + encodeURIComponent(q), {
      headers: { 'Accept': 'application/json', 'X-Subscription-Token': process.env.BRAVE_API_KEY },
      signal: AbortSignal.timeout(9000)
    });
    if (!r.ok) return res.status(200).json({ found: false, reason: 'search_' + r.status });
    const d = await r.json();
    const sites = new Set(), files = new Set();
    const images = (d.results || [])
      .map(x => ({ thumb: x.thumbnail && x.thumbnail.src, full: x.properties && x.properties.url, title: clean(x.title), link: x.url, source: clean(x.source || host(x.url)), w: x.properties && x.properties.width, h: x.properties && x.properties.height }))
      .filter(x => https(x.thumb) && https(x.full) && https(x.link))
      .filter(x => !JUNK.test(x.title + ' ' + x.link + ' ' + x.full) && !BLOCK.test(x.title))
      .filter(x => { // one photo per website, and skip the same picture posted on several sites
        const h = host(x.link), f = String(x.full).split('?')[0].split('/').pop().toLowerCase(), shape = (x.w && x.h ? x.w + 'x' + x.h : '') + '|' + x.title.toLowerCase().split(' ').slice(0, 3).join(' ');
        if (sites.has(h) || (f && files.has(f)) || (x.w && files.has(shape))) return false;
        sites.add(h); if (f) files.add(f); if (x.w) files.add(shape); return true;
      })
      .slice(0, 8)
      .map(x => ({ thumb: x.thumb, full: x.full, title: x.title.slice(0, 120), source: x.source.slice(0, 60), link: x.link }));
    return res.status(200).json({ found: images.length > 0, images });
  } catch (e) {
    return res.status(200).json({ found: false, reason: 'error' });
  }
};
