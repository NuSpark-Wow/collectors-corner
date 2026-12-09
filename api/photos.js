// The Collector's Corner — real photos only, from Wikimedia Commons, freely licensed only
// No key needed. Only public domain and Creative Commons photos are returned, with credit.
// If nothing safe is found, the tool shows "Photo not shown here" with See the Real One and Copy to Another AI.

const { originOk, kvGet, kvSet } = require('./_shared');

const DAYS30 = 60 * 60 * 24 * 30;
const FREE = /(public domain|^pd|cc0|cc[ -]by|cc[ -]by-sa|attribution|no restrictions)/i;
const NOT_FREE = /(fair use|non-free|all rights reserved|copyrighted|\bnc\b|\bnd\b|-nc|-nd)/i;
const STOP = new Set(['the', 'a', 'an', 'of', 'and', 'by', 'in', 'on', 'for', 'with', 'stamp', 'coin', 'doll', 'set', 'card', 'toy', 'vintage', 'antique', 'old', 'original']);

// Characters and artwork owned by companies are never shown, even if a photo is labeled free
const BLOCK = /(thomas the tank|thomas & friends|thomas and friends|disney|mickey|minnie|marvel|superman|batman|spider-?man|wonder woman|pokemon|pok\u00e9mon|pikachu|star wars|barbie|hello kitty|snoopy|peanuts|looney|bugs bunny|sesame|muppet|transformers|g\.?i\.? joe|cabbage patch|comic book cover|action comics|amazing fantasy)/i;

const strip = s => String(s || '').replace(/<[^>]+>/g, '').replace(/\s+/g, ' ').trim();

function keyWords(q) {
  return String(q).toLowerCase().replace(/[^a-z0-9 ]/g, ' ').split(/\s+/).filter(w => w.length > 2 && !STOP.has(w));
}

module.exports = async (req, res) => {
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  const q = String((req.query && req.query.q) || '').replace(/\s+/g, ' ').trim().slice(0, 80);
  if (!q) return res.status(400).json({ error: 'No search' });
  if (BLOCK.test(q)) return res.status(200).json({ found: false, blocked: true });

  const key = 'cc:photo:v1:' + q.toLowerCase();
  const saved = await kvGet(key);
  if (saved) return res.status(200).json(saved);

  const url = 'https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=10'
    + '&gsrsearch=' + encodeURIComponent(q + ' filetype:bitmap')
    + '&prop=imageinfo&iiprop=url|extmetadata|mime&iiurlwidth=640';
  try {
    const r = await fetch(url, { headers: { 'User-Agent': 'LearnWowCollectorsCorner/1.0 (https://nusparklearnwow.com)' } });
    if (!r.ok) return res.status(200).json({ found: false });
    const d = await r.json();
    const pages = Object.values((d.query && d.query.pages) || {}).sort((a, b) => (a.index || 0) - (b.index || 0));
    const words = keyWords(q);
    for (const p of pages) {
      const info = p.imageinfo && p.imageinfo[0];
      if (!info || !/image\/(jpeg|png|webp)/.test(info.mime || '')) continue;
      const meta = info.extmetadata || {};
      const lic = strip(meta.LicenseShortName && meta.LicenseShortName.value);
      if (!lic || !FREE.test(lic) || NOT_FREE.test(lic)) continue;
      const title = String(p.title || '').replace(/^File:/, '').replace(/\.[a-z]+$/i, '');
      const hay = (title + ' ' + strip(meta.ImageDescription && meta.ImageDescription.value)).toLowerCase();
      // The photo must mention the main words of the item, so we don't show the wrong thing
      if (BLOCK.test(hay)) continue;
      const hits = words.filter(w => hay.includes(w)).length;
      if (words.length && hits < Math.min(2, words.length)) continue;
      const out = {
        found: true,
        src: info.thumburl || info.url,
        title: title.replace(/_/g, ' ').slice(0, 120),
        license: lic,
        artist: strip(meta.Artist && meta.Artist.value).slice(0, 80) || 'Unknown',
        page: info.descriptionurl
      };
      await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }
    const none = { found: false };
    await kvSet(key, none, 60 * 60 * 24 * 7);
    return res.status(200).json(none);
  } catch (e) {
    return res.status(200).json({ found: false });
  }
};
