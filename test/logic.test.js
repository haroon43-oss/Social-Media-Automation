// Tests for the pure logic (no network, no Firebase). Run: npm test
const assert = require('assert');
const { bestSlot, localParts } = require('../src/schedule');
const { summarize, fit, normTag, parseReference, extractHashtags } = require('../src/common');

let n = 0;
const t = (name, fn) => { fn(); n++; console.log('ok -', name); };

t('hashtags are extracted and normalized', () => {
  assert.deepStrictEqual(extractHashtags('Great #Fitness tips #home_workout!'), ['#fitness', '#home_workout']);
  assert.strictEqual(normTag('#Fit Ness!'), 'fitness');
});

t('fit shortens at a word boundary', () => {
  assert.ok(fit('one two three four five six seven', 15).length <= 15);
  assert.strictEqual(fit('short', 20), 'short');
});

t('summarize counts hashtags and terms', () => {
  const s = summarize([
    { title: 'Home workout for beginners', description: '#fitness #workout' },
    { title: 'Home workout no equipment', description: '#fitness' },
  ]);
  assert.strictEqual(s.hashtags[0].value, '#fitness');
  assert.strictEqual(s.terms[0].value, 'home');
});

t('parseReference reads one post per line', () => {
  assert.strictEqual(parseReference('a\n\nb\n').length, 2);
});

t('bestSlot follows the best hour in history', () => {
  const tz = 'Asia/Karachi';
  // 10 posts at 20:00 local with high scores, 10 at 08:00 with low scores
  const history = [];
  for (let i = 1; i <= 10; i++) {
    const day = new Date(Date.UTC(2026, 9, i, 15, 0)); // 15:00 UTC = 20:00 PKT
    history.push({ publishedAt: day.toISOString(), score: 1000 });
    const low = new Date(Date.UTC(2026, 9, i, 3, 0)); // 03:00 UTC = 08:00 PKT
    history.push({ publishedAt: low.toISOString(), score: 100 });
  }
  const slot = bestSlot({ history, tz, now: new Date('2026-11-29T06:00:00Z') });
  assert.strictEqual(localParts(slot.at, tz).hour, 20);
  assert.strictEqual(localParts(slot.at, tz).minute, 0);
  assert.ok(slot.at > new Date('2026-11-29T06:15:00Z'));
  assert.match(slot.reason, /Best window/);
});

t('bestSlot falls back to defaults with little history', () => {
  const slot = bestSlot({ history: [], tz: 'Europe/London', now: new Date('2026-11-29T06:00:00Z') });
  assert.match(slot.reason, /typical high-activity hours/);
});

t('bestSlot keeps distance from already booked times', () => {
  const now = new Date('2026-11-29T06:00:00Z');
  const first = bestSlot({ history: [], tz: 'UTC', now });
  const second = bestSlot({ history: [], tz: 'UTC', now, taken: [first.at.toISOString()] });
  assert.ok(Math.abs(second.at - first.at) >= 6 * 3600000);
});

t('bestSlot survives an invalid time zone', () => {
  const slot = bestSlot({ history: [], tz: 'Not/AZone', now: new Date('2026-11-29T06:00:00Z') });
  assert.ok(slot.at instanceof Date);
});

console.log(`\n${n} tests passed`);
