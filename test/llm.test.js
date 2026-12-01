// Checks the Gemini request shape and answer parsing (fetch is stubbed; no network).
const assert = require('assert');
process.env.GEMINI_API_KEY = 'test-key';
process.env.GEMINI_MODEL = 'gemini-test-model';
const llm = require('../src/llm');

const sent = [];
const answer = (parts) => async (url, init) => {
  sent.push({ url, init });
  return { ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ content: { parts }, finishReason: 'STOP' }] }) };
};

(async () => {
  global.fetch = answer([{ thought: true, text: 'thinking...' }, { text: '```json\n{"topics":["a"]}\n```' }]);
  const out = await llm.analyze({ niche: 'Travel', platform: 'YouTube', items: [{ title: 't', description: 'd', metrics: {} }], summary: {} });
  assert.deepStrictEqual(out, { topics: ['a'] }); // thinking text ignored, code fences stripped

  const { url, init } = sent[0];
  assert.strictEqual(url, 'https://generativelanguage.googleapis.com/v1beta/models/gemini-test-model:generateContent');
  assert.strictEqual(init.headers['x-goog-api-key'], 'test-key');
  const body = JSON.parse(init.body);
  assert.ok(body.systemInstruction.parts[0].text.includes('strategist'));
  assert.strictEqual(body.generationConfig.responseMimeType, 'application/json');
  assert.strictEqual(body.contents[0].role, 'user');
  console.log('ok - Gemini request has the right URL, key header, system prompt and JSON mode');

  global.fetch = async () => ({ ok: false, status: 404, statusText: 'Not Found', text: async () => JSON.stringify({ error: { message: 'model not found' } }) });
  await assert.rejects(() => llm.ask('s', 'u'), /Set GEMINI_MODEL/);
  console.log('ok - an unknown model gives a clear hint');

  global.fetch = async () => ({ ok: true, status: 200, text: async () => JSON.stringify({ candidates: [{ finishReason: 'SAFETY' }] }) });
  await assert.rejects(() => llm.ask('s', 'u'), /SAFETY/);
  console.log('ok - a blocked answer reports why');
  console.log('\n3 Gemini tests passed');
})().catch((e) => { console.error('FAILED:', e); process.exit(1); });
