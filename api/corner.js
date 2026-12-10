// The Collector's Corner — main AI endpoint
// Modes: section (one of the 5 shelf tours), ask (Ask the Curator), quiz (Collector's Quiz), report (Collector's Report)
// Needs in Vercel Environment Variables: ANTHROPIC_API_KEY (required).
// Optional: CC_MODEL (richer model), CC_FAST_MODEL (faster model), CC_DAILY_LIMIT, LOCK_OFF=1 (testing only)
// Saving: connect the learnwow-usage Upstash database so each shelf section is written once and saved for 30 days.

const { originOk, kvGet, kvSet, overLimit, readBody } = require('./_shared');

const MODEL = process.env.CC_MODEL || 'claude-sonnet-5-5';
const FAST_MODEL = process.env.CC_FAST_MODEL || 'claude-haiku-5-5';
const PFX = 'cc:v2:';
const DAYS30 = 60 * 60 * 24 * 30;

const clip = (s, n) => String(s || '').replace(/\s+/g, ' ').trim().slice(0, n);
const norm = s => String(s || '').toLowerCase().trim().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);
const BAD = /\b(nude|naked|nsfw|sex|erotic|porn|gore|murder|suicide|bomb|weapon|terror|nazi|hate|drugs?)\b/i;

const VOICE = `You are the Curator of The Collector's Corner, a Learn...Wow! experience about the history of hobbies and collecting: stamps, coins, trains, dolls, toys, cards, gems, watches, records, comics, brand memorabilia, kitchen collectibles and more.
Audience: curious adults of every age (lifelong collectors, nostalgic grandparents, beginners, families). Warm, vivid and clear, like a friendly expert behind the counter of a great collectors' shop. Plain English.
Rules you always follow:
- ACCURACY FIRST. Only state facts you are confident are documented: years, makers, famous pieces, auction records. If a detail is uncertain or disputed, say so plainly ("about", "around", "accounts differ") or leave it out. Never invent dates, prices, records, items, companies or events.
- Prices: only give an auction or sale figure when it is well documented, always with the year (for example "sold for about $2 million in 2023"). Prices change; never promise what anything is worth today.
- You are NOT an appraiser. Never tell a visitor what their own item is worth. Point them to a certified appraiser or grading service instead.
- Focus on the OBJECTS and the hobby: how it began, how it grew, how collectors talk, what makes pieces special. Makers and companies may be named. Do not center stories on celebrities or private people.
- Speak to BOTH kinds of hobbyists: people who collect and display, and people who build, run, play or use (for example train layouts, playing records, wearing vintage jewelry).
- Bring in warm, shared memories people actually lived (for example the stiff pink gum in a pack of baseball cards, or a train circling the Christmas tree), but only memories that were common and well known.
- Family friendly. Items tied to smoking or alcohol (cigarette machines, lighters, beer signs) may be described plainly as history, never made to look glamorous.
- Characters owned by companies (for example Thomas the Tank Engine, Barbie, comic book heroes) may be named and their history told, but never described as images to draw.
- Explain every collecting term simply the first time it appears, and wrap each key term or name in <b></b> (about 3 to 6 per paragraph).
- Neutral and fair. Friendly, never salesy. No investment advice.
- National, not local: examples should be known across the country (or world).
- US spelling. Never describe Learn...Wow! itself as "free".
- Plain text only inside JSON values, except <b></b>. No markdown, no asterisks, no emoji.
- Inside JSON text values, never use double quotes. Use single quotes for names, slogans and nicknames (for example the 'Brownie' camera).`;

const UNKNOWN_RULE = `If the shelf is not a real collecting hobby you can describe accurately, or is inappropriate, reply only {"unknown":true,"message":"one friendly sentence saying the Corner can't find a reliable history for that hobby and suggesting a well-known collectible to try"}.`;

const PHOTO_RULE = `"photo": a 2 to 5 word archive search starting with the item's exact name (for example "Inverted Jenny stamp" or "Lionel 400E locomotive"), used to look for a real, freely licensed photo.`;

const SECTIONS = {
  history: {
    tokens: 3200,
    ask: `Write THE HISTORY of this hobby: how collecting it began, how it grew, its golden ages, how it changed, and where it stands today.
JSON: {"title":"short inviting title","intro":"one sentence hook","paragraphs":["exactly 6 paragraphs, 4 to 6 sentences each"],"timeline":[{"year":"year or decade","event":"one sentence"}],"didyouknow":"one surprising true fact","remember":"Remember When: 3 to 4 sentences of warm, shared memories people lived with this hobby"}
The timeline has exactly 8 entries, oldest first.`
  },
  lingo: {
    tokens: 2600,
    ask: `Write THE LINGO: the words collectors of this hobby use, explained in plain English.
JSON: {"title":"short title","intro":"one or two sentences","terms":[{"term":"the word","meaning":"plain-English meaning in 1 to 2 sentences","example":"short example of it in use"}],"tip":"one sentence on the term beginners mix up most"}
Exactly 12 terms, most useful first. For model trains, include gauge vs. scale and the main sizes.`
  },
  names: {
    tokens: 3000,
    ask: `Write FAMOUS NAMES: the makers, brands and legendary pieces every collector of this hobby should know.
JSON: {"title":"short title","intro":"one or two sentences","names":[{"name":"maker, brand or famous piece","kind":"Maker or Brand or Famous Piece","era":"years or decade","why":"2 to 3 sentences on why it matters to collectors", ${PHOTO_RULE}}]}
Exactly 8 names, a mix of makers/brands and famous pieces, best known first.`
  },
  value: {
    tokens: 3200,
    ask: `Write WHAT MAKES IT VALUABLE: what collectors look for, plus famous finds.
JSON: {"title":"short title","intro":"one or two sentences","factors":[{"factor":"short name like Condition or Rarity","explain":"2 sentences in plain English"}],"finds":[{"item":"exact name of a famous piece","year":"year made","story":"2 to 3 sentences on why it is legendary","record":"a well documented sale with year, or empty string if you are not sure", ${PHOTO_RULE},"sure":"one short sentence on how well documented this is"}],"fakes":"2 to 3 sentences on how fakes or reproductions are spotted in this hobby"}
Exactly 6 factors and exactly 6 finds.`
  },
  start: {
    tokens: 2600,
    ask: `Write HOW TO START: a friendly beginner's guide to collecting this, on any budget.
JSON: {"title":"short title","intro":"one or two sentences","love":"Why People Love It: 3 to 4 vivid sentences that make a reader think I should try this (for example a tiny lit-up town on a train layout at night)","today":"Then and Now: 2 to 3 sentences on what the hobby looks like today (shows, clubs, online, new makers)","steps":[{"step":"short step name","detail":"2 sentences"}],"budget":[{"level":"Under $25 or $25 to $100 or $100 to $500 or Serious Collector","idea":"2 sentences"}],"care":["4 short tips on storing and caring for the collection"],"learn":["4 kinds of places to learn more, like clubs, shows, museums, guides (name well known national organizations only if you are sure they exist)"]}
Exactly 6 steps, exactly 4 budget levels in that order, exactly 4 care tips, exactly 4 places to learn.`
  }
};

async function callClaude(model, system, messages, maxTokens, waitMs) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), waitMs || 80000);
  let r;
  try {
    r = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      signal: ctrl.signal,
      headers: { 'content-type': 'application/json', 'x-api-key': process.env.ANTHROPIC_API_KEY, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: maxTokens, system, messages, ...(/haiku/i.test(model) ? { thinking: { type: 'disabled' } } : {}) })
    });
  } catch (e) { clearTimeout(timer); throw new Error(e.name === 'AbortError' ? 'AI took too long' : String(e.message || e)); }
  clearTimeout(timer);
  if (!r.ok) { const t = await r.text(); throw new Error('AI error ' + r.status + ': ' + t.slice(0, 300)); }
  const data = await r.json();
  if (data.stop_reason === 'max_tokens') throw new Error('TOO_LONG: reply was cut off');
  const text = (data.content || []).filter(c => c.type === 'text').map(c => c.text || '').join('');
  if (!text.trim()) throw new Error('Empty reply');
  return text;
}

// Fixes the most common slip: a double quote inside a text value (like the "Brownie" camera)
function repairJSON(t) {
  let out = '', inStr = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (inStr) {
      if (c === '\\') { out += c + (t[i + 1] || ''); i++; continue; }
      if (c === '\n' || c === '\r' || c === '\t') { out += ' '; continue; }
      if (c === '"') {
        let j = i + 1; while (j < t.length && /\s/.test(t[j])) j++;
        const nx = t[j];
        if (nx === undefined || nx === ',' || nx === '}' || nx === ']' || nx === ':') { inStr = false; out += c; }
        else out += "'";
        continue;
      }
      out += c;
    } else {
      if (c === '"') inStr = true;
      out += c;
    }
  }
  return out.replace(/,\s*([}\]])/g, '$1');
}

function parseJSON(text) {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < 0) throw new Error('No JSON in reply');
  const raw = text.slice(a, b + 1);
  try { return JSON.parse(raw); } catch (e) { return JSON.parse(repairJSON(raw)); }
}

// Tries the chosen model, then a stricter retry, then the other model
async function callJSON(model, system, user, maxTokens) {
  const strict = '\n\nIMPORTANT: Your whole reply must be ONE valid JSON object, starting with { and ending with }. No words before or after it. Inside text values, use single quotes instead of double quotes.';
  const other = model === MODEL ? FAST_MODEL : MODEL;
  const plan = [[model, false, maxTokens], [model, true, Math.round(maxTokens * 1.4)], [other, true, Math.round(maxTokens * 1.4)]];
  let last = '';
  const start = Date.now();
  const BUDGET = 82000; // stays under Vercel's 90-second limit so visitors get a clean "try again"
  for (const [m, isStrict, tok] of plan) {
    const left = BUDGET - (Date.now() - start);
    if (left < 15000) break; // not enough time for another try
    try {
      const text = await callClaude(m, system + (isStrict ? strict : ''), [{ role: 'user', content: user + (isStrict ? strict : '') }], tok, left);
      try { return parseJSON(text); } catch (e) { last = 'Reply was not JSON'; }
    } catch (e) { last = String(e.message || e); }
  }
  throw new Error(last);
}

function shelfLine(body) {
  const shelf = clip(body.shelf, 60);
  const hint = clip(body.hint, 200);
  return 'Shelf (hobby): ' + shelf + (hint ? '\nCovers: ' + hint : '') + (body.custom ? '\n(The visitor added this shelf themselves.)\n' + UNKNOWN_RULE : '');
}

module.exports = async (req, res) => {
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'POST') return res.status(405).json({ error: 'Use POST' });
  if (!originOk(req)) return res.status(403).json({ error: 'This tool only works on the Learn...Wow! website.' });
  if (!process.env.ANTHROPIC_API_KEY) return res.status(500).json({ error: 'Missing ANTHROPIC_API_KEY in Vercel settings.' });

  const body = readBody(req);
  const mode = String(body.mode || '');
  const shelf = clip(body.shelf, 60);
  if (!shelf && mode !== 'attic') return res.status(400).json({ error: 'Pick a shelf first.' });
  if (BAD.test(shelf) || BAD.test(String(body.question || ''))) {
    return res.status(200).json({ unknown: true, message: 'The Corner sticks to collecting and hobbies. Try a shelf like stamps, coins or model trains.' });
  }
  if (await overLimit(req, 'ai')) return res.status(429).json({ error: 'You have reached today\'s limit. Please come back tomorrow.' });

  try {
    if (mode === 'section') {
      const sec = SECTIONS[body.section];
      if (!sec) return res.status(400).json({ error: 'Unknown section' });
      const key = PFX + 'sec:' + norm(shelf) + ':' + body.section;
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const out = await callJSON(FAST_MODEL, VOICE, shelfLine(body) + '\n\n' + sec.ask, sec.tokens);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'shop') {
      const key = PFX + 'shop:' + norm(shelf);
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `Set up THE SHOP for this shelf: the first thing a visitor sees, like walking into a great hobby shop or museum room.
JSON: {"welcome":"2 to 3 warm sentences welcoming the visitor to this shelf","scene":"one or two sentences describing a realistic, inviting shop or display scene for an AI picture: the kind of place, the era, lighting, the objects on display in general terms. Include a few happy visitors of different ages and backgrounds (for example a Black grandfather and grandchild, a woman browsing). Do NOT name any brand, company, character, real person, logo, sign text or trademark (for example 'A cozy 1950s hobby shop with a toy train circling a snowy miniature village in the front window, warm lamplight, shelves of colorful boxes')","case":[{"item":"exact name of a real, well-known piece","caption":"one or two sentences on why it is cool, with key words in <b></b>",${PHOTO_RULE},"generic":true or false (true only if it is a general type of object with no brand, character or famous one-of-a-kind identity, for example 'a 1930s green Depression glass bowl')}],"love":"one vivid sentence on why people love this hobby"}
The display case has exactly 6 pieces: a mix of famous rarities and everyday classics people may own.`;
      const out = await callJSON(FAST_MODEL, VOICE, shelfLine(body) + '\n\n' + ask, 2400);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    if (mode === 'attic') {
      const desc = clip(body.question, 600);
      const img = body.image && typeof body.image === 'string' && body.image.startsWith('data:image/') ? body.image : '';
      if (!desc && !img) return res.status(400).json({ error: 'Describe your find or add a photo first.' });
      const shelves = clip(body.shelves, 600);
      const ask = `ATTIC FIND: a visitor found something (in an attic, a drawer, a family box) and wants to know what it might be.
${desc ? 'Their description: ' + desc : 'They only sent a photo.'}
Shelves in the Corner: ${shelves}

Tell them what it most likely is, from about when, and which shelf to explore. Be honest about uncertainty: you can't inspect it in person.
Never give a price or value. Say that a certified appraiser or grading service can tell them what it's worth.
If you truly can't tell, reply {"clarify":"one short friendly question asking for the detail you need, like markings on the bottom or the size"}.
Otherwise reply {"what":"what it most likely is, in a few words","era":"likely years or decade","sure":"High or Medium or Low","about":["2 to 3 short paragraphs with key words in <b></b>"],"check":["4 things to look for to confirm it (marks, stamps, materials, labels)"],"shelf":"the best matching shelf name from the list, or Other","care":"one sentence on keeping it safe"}`;
      const content = [];
      if (img) {
        const m = img.match(/^data:(image\/(?:jpeg|png|webp|gif));base64,(.+)$/);
        if (m && m[2].length < 6000000) content.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
      }
      content.push({ type: 'text', text: ask });
      let out = null, last = '';
      for (const m of [MODEL, FAST_MODEL]) {
        try { out = parseJSON(await callClaude(m, VOICE, [{ role: 'user', content }], 1800)); break; } catch (e) { last = String(e.message || e); }
      }
      if (!out) throw new Error(last);
      return res.status(200).json(out);
    }

    if (mode === 'quiz') {
      const level = ['Easy', 'Medium', 'Hard'].includes(body.level) ? body.level : 'Medium';
      const seed = Math.floor(Math.random() * 100000);
      const ask = `Write a COLLECTOR'S QUIZ about this hobby at ${level} level (variety code ${seed}: pick a fresh mix of history, lingo, famous pieces and care).
JSON: {"questions":[{"q":"question","options":["4 answer choices"],"answer":0,"why":"one or two sentences explaining the right answer, with key words in <b></b>"}]}
Exactly 6 questions. "answer" is the index (0 to 3) of the correct option. Only ask about well documented facts. Vary which position holds the right answer.`;
      const out = await callJSON(FAST_MODEL, VOICE, shelfLine(body) + '\n\n' + ask, 2400);
      return res.status(200).json(out);
    }

    if (mode === 'ask') {
      const q = clip(body.question, 600);
      if (!q) return res.status(400).json({ error: 'Type or say a question first.' });
      const context = clip(body.context, 1500);
      const history = Array.isArray(body.history) ? body.history.slice(-6) : [];
      const prior = history.map(h => (h.role === 'user' ? 'Visitor: ' : 'Curator: ') + clip(h.text, 500)).join('\n');
      const ask = `A visitor asks the Curator a follow-up question about this shelf.
${context ? 'What they were just reading: ' + context + '\n' : ''}${prior ? 'Conversation so far:\n' + prior + '\n' : ''}Visitor's question: ${q}

If the question is too vague to answer well, reply {"clarify":"one short friendly question asking what they mean"}.
If they ask what their own item is worth, explain what affects value in general and recommend a certified appraiser or grading service, without naming a price.
Otherwise reply {"answer":["2 to 4 short paragraphs"],"more":["3 short follow-up questions they might ask next"]}.`;
      const out = await callJSON(MODEL, VOICE, shelfLine(body) + '\n\n' + ask, 1800);
      return res.status(200).json(out);
    }

    if (mode === 'report') {
      const double = !!body.double;
      const key = PFX + 'rep:' + norm(shelf) + ':' + (double ? 'd' : 's');
      const saved = await kvGet(key);
      if (saved) return res.status(200).json(Object.assign({ saved: true }, saved));
      const ask = `Write the COLLECTOR'S REPORT: a complete, readable guide to this hobby a visitor can keep.
JSON: {"title":"report title","summary":"2 to 3 sentence overview","sections":[{"heading":"section heading","paragraphs":["paragraphs"]}],"glossary":[{"term":"word","meaning":"plain-English meaning"}],"note":"one sentence reminding readers this is not an appraisal and prices change"}
Sections in this order: How It All Began, The Golden Age, How Collecting Changed, The Lingo That Matters, Famous Makers and Pieces, What Makes a Piece Valuable, Spotting Fakes and Reproductions, Starting Your Own Collection.
${double ? 'This is the DOUBLE-LENGTH version: each section has 4 paragraphs of 4 to 6 sentences. Glossary has 12 terms.' : 'Each section has 2 paragraphs of 4 to 5 sentences. Glossary has 8 terms.'}`;
      const out = await callJSON(MODEL, VOICE, shelfLine(body) + '\n\n' + ask, double ? 9000 : 5000);
      if (!out.unknown) await kvSet(key, out, DAYS30);
      return res.status(200).json(out);
    }

    return res.status(400).json({ error: 'Unknown mode' });
  } catch (e) {
    return res.status(500).json({ error: 'The Curator is busy right now. Please try again in a moment.', detail: String(e.message || e).slice(0, 200) });
  }
};
