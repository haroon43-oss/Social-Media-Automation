const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Small fetch wrapper: JSON in/out, readable errors, never puts tokens in error text.
async function req(url, { method = 'GET', token, headers = {}, json, form, body } = {}) {
  const h = { ...headers };
  if (token) h.Authorization = `Bearer ${token}`;
  let b = body;
  if (json) { h['Content-Type'] = 'application/json'; b = JSON.stringify(json); }
  if (form) { h['Content-Type'] = 'application/x-www-form-urlencoded'; b = new URLSearchParams(form).toString(); }
  const r = await fetch(url, { method, headers: h, body: b });
  const text = await r.text();
  let data;
  try { data = text ? JSON.parse(text) : {}; } catch { data = { raw: text.slice(0, 300) }; }
  if (!r.ok) {
    const u = new URL(url);
    const m = data?.error?.message || data?.error_description || data?.error?.code || data?.raw || r.statusText;
    throw new Error(`${method} ${u.host}${u.pathname} failed (${r.status}): ${typeof m === 'string' ? m : JSON.stringify(m)}`);
  }
  return data;
}

module.exports = { req, sleep };
