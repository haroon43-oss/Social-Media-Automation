// Google Gemini (generateContent REST API). Model comes from GEMINI_MODEL.
const { req } = require('./http');
const { env } = require('./config');
const { clip } = require('./common');

async function ask(system, user) {
  if (!env('GEMINI_API_KEY')) throw new Error('GEMINI_API_KEY is missing in .env');
  const model = env('GEMINI_MODEL', 'gemini-3.5-flash');
  let r;
  try {
    r = await req(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST',
      headers: { 'x-goog-api-key': env('GEMINI_API_KEY') },
      json: {
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: user }] }],
        // room for the model's own thinking as well as the JSON answer
        generationConfig: { responseMimeType: 'application/json', maxOutputTokens: 8192, temperature: 0.7 },
      },
    });
  } catch (e) {
    if (/\(404\)/.test(e.message)) throw new Error(`${e.message} Set GEMINI_MODEL in .env to a model your key can use.`);
    throw e;
  }
  const parts = r.candidates?.[0]?.content?.parts || [];
  const text = parts.filter((p) => !p.thought).map((p) => p.text || '').join('');
  if (!text) throw new Error(`Gemini returned no text (${r.candidates?.[0]?.finishReason || r.promptFeedback?.blockReason || 'unknown reason'}). Run again.`);
  return text;
}

async function askJson(system, user) {
  const text = await ask(`${system}\nReply with a single JSON object and nothing else.`, user);
  const m = text.replace(/```json|```/g, '').match(/\{[\s\S]*\}/);
  if (!m) throw new Error('Gemini did not return JSON. Run again.');
  try { return JSON.parse(m[0]); } catch { throw new Error('Gemini returned malformed JSON. Run again.'); }
}

const compact = (items) => items.map((i) => ({ title: i.title, text: clip(i.description, 200), metrics: i.metrics, tags: (i.tags || []).slice(0, 8) }));

// 1) What is working in this niche right now?
function analyze({ niche, platform, items, summary }) {
  return askJson(
    'You are a social media strategist. You study what performs in a niche and describe the patterns behind it. You describe patterns; you never tell the user to copy a competitor.',
    JSON.stringify({
      task: `Analyze these top-performing ${platform} posts in the niche "${niche}".`,
      posts: compact(items),
      computed: summary,
      return: {
        topics: ['5-8 angles or topics that are trending in this niche right now'],
        titleFormulas: [{ pattern: 'a reusable title structure', example: 'an original example about the niche' }],
        hooks: ['4-6 opening hooks that work here'],
        descriptionStructure: 'how strong descriptions or captions are built',
        hashtagStrategy: 'how hashtags are used (how many, broad vs niche)',
        audience: 'who watches this and what they want',
        avoid: ['things that look overused or risky'],
      },
    })
  );
}

// 2) Which of my videos fits the trends best, and which thumbnail goes with it?
function pickAssets({ platform, niche, analysis, videos, thumbs }) {
  return askJson(
    "You pick which video from a creator's library is best to publish next, based on what is trending in their niche.",
    JSON.stringify({
      platform, niche,
      trendingTopics: analysis?.topics || [],
      videos: videos.map((v) => ({ name: v.name, about: v.info || 'No description file; judge by the file name only' })),
      thumbnails: thumbs.map((t) => ({ name: t.name })),
      return: { videoName: 'exact file name of one video', thumbName: 'exact file name of the best thumbnail, or null', reason: 'one plain sentence' },
    })
  );
}

// 3) Title, description and hashtags
function writeMetadata({ platform, niche, analysis, summary, video, limits, language, tone, format }) {
  return askJson(
    `You write ${platform} copy for creators. Rules: write original wording (never reuse a competitor's title); describe only what the video info supports and do not invent facts, results or claims; no misleading clickbait; no banned or irrelevant hashtags; keep to the limits given.`,
    JSON.stringify({
      niche, platform, language: language || 'English', tone: tone || 'clear and friendly', format: format || 'long',
      limits,
      video: video || 'No description available; keep claims generic.',
      patterns: {
        topics: analysis?.topics, titleFormulas: analysis?.titleFormulas, hooks: analysis?.hooks,
        descriptionStructure: analysis?.descriptionStructure, hashtagStrategy: analysis?.hashtagStrategy,
      },
      hashtagCandidates: (summary?.hashtags || []).map((h) => h.value),
      return: {
        title: limits.captionOnly ? 'a one-line hook that opens the caption' : 'the title',
        description: 'the description or caption body (no hashtags in it)',
        hashtags: ['hashtags without the # symbol, most relevant first'],
      },
    })
  );
}

module.exports = { analyze, pickAssets, writeMetadata, ask };
