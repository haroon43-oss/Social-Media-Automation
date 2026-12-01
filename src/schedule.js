const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

function localParts(date, tz) {
  const f = new Intl.DateTimeFormat('en-US', { timeZone: tz, weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' });
  const p = Object.fromEntries(f.formatToParts(date).map((x) => [x.type, x.value]));
  return { dow: DOW.indexOf(p.weekday), hour: Number(p.hour) % 24, minute: Number(p.minute) };
}

// How much better than average each hour-of-day and day-of-week performs.
// Buckets with little data are pulled toward 1 (= average) so one lucky post can't dominate.
function liftTables(history, tz) {
  const mean = history.reduce((a, h) => a + h.score, 0) / history.length || 1;
  const hour = Array.from({ length: 24 }, () => ({ s: 0, n: 0 }));
  const dow = Array.from({ length: 7 }, () => ({ s: 0, n: 0 }));
  for (const h of history) {
    const p = localParts(new Date(h.publishedAt), tz);
    hour[p.hour].s += h.score; hour[p.hour].n++;
    dow[p.dow].s += h.score; dow[p.dow].n++;
  }
  const K = 2;
  const lift = (b) => (b.s + K * mean) / (b.n + K) / mean;
  return { hour: hour.map(lift), dow: dow.map(lift) };
}

// Used when the account has too little history: typical "audience is awake" hours.
function defaultLift({ dow, hour }) {
  const weekend = dow === 0 || dow === 6;
  if (weekend) return hour >= 10 && hour <= 14 ? 1.15 : hour >= 17 && hour <= 20 ? 1.0 : 0.65;
  if (hour >= 17 && hour <= 21) return 1.2;
  if (hour >= 11 && hour <= 13) return 1.0;
  if (hour >= 7 && hour <= 9) return 0.85;
  return 0.6;
}

const validTz = (tz) => { try { localParts(new Date(), tz); return tz; } catch { return 'UTC'; } };

/**
 * history: [{ publishedAt, score }] from the channel's own past posts
 * taken:   ISO times already booked for this platform (keeps posts apart)
 * Returns { at: Date, reason: string }
 */
function bestSlot({ history = [], tz = 'UTC', now = new Date(), minLeadMin = 15, maxDays = 7, taken = [], minGapHours = 6 }) {
  tz = validTz(tz);
  const usable = history.filter((h) => h.publishedAt && Number.isFinite(h.score) && h.score >= 0);
  const useHistory = usable.length >= 5;
  const t = useHistory ? liftTables(usable, tz) : null;
  const start = new Date(now.getTime() + minLeadMin * 60000);
  let best = null;

  for (let i = 0; i < maxDays * 24; i++) {
    let c = new Date(start.getTime() + i * 3600000);
    const p = localParts(c, tz);
    c = new Date(c.getTime() - p.minute * 60000 - c.getUTCSeconds() * 1000 - c.getUTCMilliseconds()); // top of the local hour
    if (c < start) continue;
    if (taken.some((x) => Math.abs(c - new Date(x)) < minGapHours * 3600000)) continue;
    const lp = localParts(c, tz);
    const lift = useHistory ? t.hour[lp.hour] * Math.sqrt(t.dow[lp.dow]) : defaultLift(lp);
    const score = lift * (1 - 0.12 * (i / (maxDays * 24))); // gentle preference for sooner
    if (!best || score > best.score) best = { at: c, score, lift, lp };
  }
  if (!best) return { at: start, reason: 'No free window found, publishing as soon as allowed.' };

  const when = `${DOW[best.lp.dow]} ${String(best.lp.hour).padStart(2, '0')}:00 (${tz})`;
  const reason = useHistory
    ? `Best window in your last ${usable.length} posts: ${when}, about ${best.lift.toFixed(1)}x your usual engagement.`
    : `Only ${usable.length} past posts to learn from, so using typical high-activity hours: ${when}.`;
  return { at: best.at, reason };
}

module.exports = { bestSlot, localParts, liftTables };
