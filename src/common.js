const HASHTAG = /#[\p{L}\p{N}_]{2,40}/gu;
const STOP = new Set(
  'the a an and or of to in on for with is are was be this that it you your my i we how what why when from by at as not no do does did can will just about into more most best top new vs get got have has'.split(' ')
);

const extractHashtags = (t = '') => (String(t).match(HASHTAG) || []).map((s) => s.toLowerCase());

function countTop(arr, n = 15) {
  const m = new Map();
  for (const x of arr) m.set(x, (m.get(x) || 0) + 1);
  return [...m].sort((a, b) => b[1] - a[1]).slice(0, n).map(([value, count]) => ({ value, count }));
}

function topTerms(texts, n = 15) {
  const words = texts.flatMap((t) => (String(t).toLowerCase().match(/[\p{L}\p{N}']{3,}/gu) || []).filter((w) => !STOP.has(w)));
  return countTop(words, n);
}

const clip = (s = '', n = 300) => (String(s).length > n ? String(s).slice(0, n - 1) + '…' : String(s));

// Shorten at a word boundary, no ellipsis (for titles).
function fit(s, n) {
  s = String(s || '');
  if (s.length <= n) return s;
  const cut = s.slice(0, n);
  const i = cut.lastIndexOf(' ');
  return (i > n * 0.6 ? cut.slice(0, i) : cut).trim();
}

const normTag = (t) => String(t || '').replace(/^#/, '').replace(/[^\p{L}\p{N}_]/gu, '').toLowerCase();

// Turns raw competitor posts into hard numbers the AI can rely on.
function summarize(items) {
  const text = (i) => `${i.title || ''} ${i.description || ''}`;
  const tags = items.flatMap((i) => [...extractHashtags(text(i)), ...(i.tags || []).map((t) => '#' + normTag(t))]).filter((t) => t.length > 2);
  const lens = items.map((i) => (i.title || '').length).filter(Boolean);
  return {
    count: items.length,
    hashtags: countTop(tags, 20),
    terms: topTerms(items.map((i) => i.title || ''), 15),
    avgTitleLength: lens.length ? Math.round(lens.reduce((a, b) => a + b, 0) / lens.length) : 0,
  };
}

// For when live research isn't available: one pasted post (or caption) per line.
function parseReference(text = '') {
  return String(text).split(/\n+/).map((l) => l.trim()).filter(Boolean).slice(0, 40)
    .map((l) => ({ title: l.slice(0, 300), description: '', tags: [], metrics: {}, source: 'pasted' }));
}

const daysAgo = (iso) => Math.max(1, (Date.now() - new Date(iso).getTime()) / 864e5);

module.exports = { extractHashtags, countTop, topTerms, clip, fit, normTag, summarize, parseReference, daysAgo };
