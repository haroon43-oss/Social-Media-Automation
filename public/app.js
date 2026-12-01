const $ = (s) => document.querySelector(s);

const PLATFORMS = [
  { id: 'youtube', label: 'YouTube', provider: 'google', note: 'Videos and Shorts' },
  { id: 'instagram', label: 'Instagram', provider: 'meta', note: 'Reels. Needs a professional account linked to a Page' },
  { id: 'facebook', label: 'Facebook', provider: 'meta', note: 'Page videos' },
];
const NICHES = [
  'Fitness and workouts', 'Personal finance and investing', 'Tech reviews and gadgets', 'AI and productivity', 'Gaming',
  'Cooking and recipes', 'Travel and vlogs', 'Education and study tips', 'Islamic reminders and spirituality', 'Beauty and skincare',
  'Fashion and style', 'Motivation and self-improvement', 'Business and entrepreneurship', 'Health and wellness', 'Parenting and family',
  'Pets and animals', 'DIY and home improvement', 'Cars and motorcycles', 'Music and covers', 'Comedy and skits',
  'Real estate', 'Photography and video editing', 'News and commentary',
];
const STAGES = [['research', 'Research'], ['select', 'Pick video'], ['metadata', 'Write copy'], ['schedule', 'Choose time'], ['publish', 'Publish']];
const STATUS = { queued: 'Queued', running: 'Running', awaiting_approval: 'Waiting for your approval', scheduled: 'Waiting to publish', done: 'Done', failed: 'Needs attention' };
const DEFAULTS = { publishMode: 'schedule', autoPublish: true, format: 'long', language: 'English', youtubePrivacy: 'private' };

const state = { conns: {}, configured: {}, selected: new Set(['youtube']), jobs: [], settings: {}, open: new Set(), lastJobs: '' };

// Same-origin requests only: the server refuses calls without this header
async function api(path, opts = {}) {
  const r = await fetch(path, { ...opts, headers: { 'X-Requested-With': 'autopilot', ...(opts.json ? { 'Content-Type': 'application/json' } : {}) }, body: opts.json ? JSON.stringify(opts.json) : opts.body });
  const j = await r.json().catch(() => ({}));
  if (!r.ok) {
    const error = new Error(j.error || `Request failed (${r.status})`);
    error.status = r.status;
    throw error;
  }
  return j;
}

// Builds DOM safely (text is never parsed as HTML, so AI output cannot inject markup)
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== false && v != null) e.setAttribute(k, v === true ? '' : v);
  }
  for (const k of kids.flat()) if (k != null && k !== false) e.append(k.nodeType ? k : document.createTextNode(String(k)));
  return e;
}
const when = (iso) => new Date(iso).toLocaleString([], { dateStyle: 'medium', timeStyle: 'short' });
function toast(msg, isErr = false) { const t = $('#toast'); t.textContent = msg; t.className = 'toast' + (isErr ? ' err' : ''); t.hidden = false; }

// ---------- niche + options ----------
function buildNicheSelect() {
  const sel = $('#nichePreset');
  NICHES.forEach((n) => sel.append(h('option', { value: n }, n)));
  sel.append(h('option', { value: '__custom' }, 'Something else…'));
  sel.onchange = () => { $('#customWrap').hidden = sel.value !== '__custom'; };
}
const currentNiche = () => ($('#nichePreset').value === '__custom' ? $('#nicheCustom').value.trim() : $('#nichePreset').value);
const keywordList = () => $('#keywords').value.split(',').map((s) => s.trim()).filter(Boolean);

function readOptions() {
  const o = {};
  document.querySelectorAll('[data-s]').forEach((el) => {
    const k = el.dataset.s;
    o[k] = el.type === 'checkbox' ? el.checked : k === 'autoPublish' ? el.value === 'true' : el.value.trim();
  });
  return o;
}
function fillOptions(s) {
  const v = { ...DEFAULTS, timezone: Intl.DateTimeFormat().resolvedOptions().timeZone, ...s };
  document.querySelectorAll('[data-s]').forEach((el) => {
    const x = v[el.dataset.s];
    if (el.type === 'checkbox') el.checked = !!x; else if (x != null) el.value = String(x);
  });
}
const saveSettings = () => api('/api/settings', {
  method: 'PUT',
  json: { ...readOptions(), nichePreset: $('#nichePreset').value, customNiche: $('#nicheCustom').value.trim(), niche: currentNiche(), keywords: keywordList(), platforms: [...state.selected] },
});

// ---------- platforms ----------
async function connect(provider) {
  try { location.href = (await api(`/api/auth/${provider}`)).url; } catch (e) { toast(e.message, true); }
}
function stateText(p, conn) {
  if (!conn) return state.configured[p.provider] ? p.note : `${p.note}. Add its keys to .env first`;
  if (p.provider === 'meta') {
    const pages = conn.pages || [];
    if (p.id === 'instagram') { const ig = pages.find((x) => x.igUsername); return ig ? `Connected as @${ig.igUsername}` : 'Connected, but no Instagram account is linked to your Page'; }
    return `Connected as ${pages[0]?.name || conn.name}`;
  }
  return `Connected as ${conn.name}`;
}
function renderPlatforms() {
  $('#platforms').replaceChildren(...PLATFORMS.map((p) => {
    const conn = state.conns[p.provider], on = state.selected.has(p.id);
    return h('div', { class: 'tile' + (on ? ' on' : '') },
      h('label', {}, h('input', { type: 'checkbox', checked: on, onchange: (e) => { e.target.checked ? state.selected.add(p.id) : state.selected.delete(p.id); renderPlatforms(); } }), p.label),
      h('span', { class: 'state' + (conn ? ' ok' : '') }, stateText(p, conn)),
      conn ? null : h('button', { onclick: () => connect(p.provider) }, 'Connect'));
  }));
}
function renderPages() {
  const pages = state.conns.meta?.pages || [];
  const sel = $('#metaPage');
  sel.replaceChildren(...pages.map((pg) => h('option', { value: pg.id }, pg.name + (pg.igUsername ? ` (@${pg.igUsername})` : ''))));
  if (state.settings.metaPageId) sel.value = state.settings.metaPageId;
  $('#pageWrap').hidden = pages.length < 2;
}

// ---------- library ----------
function renderLibrary(lib, dirs) {
  const videos = lib.videos, thumbs = lib.thumbs;
  const list = (el, kind, items) => el.replaceChildren(...items.map((f) => h('li', {}, h('span', {}, f.name),
    h('button', { 'aria-label': `Delete ${f.name}`, onclick: async () => { if (confirm(`Delete ${f.name} from your folder?`)) { await api(`/api/library/${kind}/${encodeURIComponent(f.name)}`, { method: 'DELETE' }); refresh(); } } }, '×'))));
  list($('#vList'), 'videos', videos); list($('#tList'), 'thumbs', thumbs);
  $('#vCount').textContent = videos.length; $('#tCount').textContent = thumbs.length;
  $('#vDir').textContent = dirs.videos; $('#tDir').textContent = dirs.thumbs;
}
function upload(kind, files) {
  const say = (m) => { $('#uploadStatus').textContent = m; };
  let left = files.length;
  for (const f of files) {
    const xhr = new XMLHttpRequest();
    xhr.open('POST', `/api/upload/${kind}?name=${encodeURIComponent(f.name)}`);
    xhr.setRequestHeader('X-Requested-With', 'autopilot');
    xhr.upload.onprogress = (e) => e.lengthComputable && say(`Copying ${f.name}: ${Math.round((100 * e.loaded) / e.total)}%`);
    xhr.onload = () => { if (xhr.status >= 400) say(`Could not add ${f.name}: ${JSON.parse(xhr.responseText || '{}').error || xhr.status}`); else if (--left === 0) say('Done.'); refresh(); };
    xhr.onerror = () => say(`Could not add ${f.name}.`);
    xhr.send(f);
  }
}
document.querySelectorAll('[data-pick]').forEach((b) => { b.onclick = () => $('#' + b.dataset.pick).click(); });
$('#vFiles').onchange = (e) => { upload('videos', [...e.target.files]); e.target.value = ''; };
$('#tFiles').onchange = (e) => { upload('thumbs', [...e.target.files]); e.target.value = ''; };

// ---------- run ----------
$('#run').onclick = async () => {
  const platforms = [...state.selected], niche = currentNiche();
  if (!platforms.length) return toast('Pick at least one platform.', true);
  if (!niche) return toast('Choose or type a niche.', true);
  const btn = $('#run'); btn.disabled = true;
  try {
    await saveSettings();
    await api('/api/run', { method: 'POST', json: { platforms, niche, keywords: keywordList() } });
    toast('Started. Keep this program running; it carries on by itself.');
    refreshJobs();
  } catch (e) { toast(e.message, true); } finally { btn.disabled = false; }
};
const resume = async (id) => { try { await api(`/api/jobs/${id}/resume`, { method: 'POST' }); refreshJobs(); } catch (e) { toast(e.message, true); } };

// ---------- runs ----------
function renderJobs() {
  const box = $('#jobs');
  if (!state.jobs.length) return;
  box.replaceChildren(...state.jobs.map((j) => {
    const label = PLATFORMS.find((p) => p.id === j.platform)?.label || j.platform;
    const d = j.data || {}, sel = d.selection, md = d.metadata, sch = d.schedule, res = j.result;
    const facts = [];
    if (sel) facts.push(['Video', `${sel.videoName}${sel.thumbName ? ` with ${sel.thumbName}` : ''}. ${sel.reason || ''}`]);
    if (md) facts.push(['Title', md.title], ['Hashtags', md.hashtags.map((t) => '#' + t).join(' ')]);
    if (sch) facts.push(['Publish time', sch.at ? `${when(sch.at)}. ${sch.reason}` : sch.reason]);
    if (res) facts.push(['Result', res.scheduledFor ? `Scheduled on ${label} for ${when(res.scheduledFor)}` : `Posted on ${label}`], ...(res.note ? [['Note', res.note]] : []));

    return h('article', { class: 'job' },
      h('header', {}, h('h3', {}, `${label}: ${j.niche}`), h('span', { class: `badge ${j.status}` }, STATUS[j.status] || j.status)),
      h('ol', { class: 'lamps' }, STAGES.map(([k, name]) => h('li', { class: j.steps?.[k]?.state || '' }, name))),
      h('dl', { class: 'facts' }, facts.map(([a, b]) => [h('dt', {}, a), h('dd', {}, b)])),
      j.error ? h('p', { class: 'err-text' }, j.error) : null,
      res?.url ? h('p', {}, h('a', { href: res.url, target: '_blank', rel: 'noopener' }, 'Open the post')) : null,
      h('div', { class: 'actions' },
        j.status === 'awaiting_approval' ? h('button', { class: 'primary', onclick: () => resume(j.id) }, 'Approve and publish') : null,
        j.status === 'failed' ? h('button', { onclick: () => resume(j.id) }, 'Try again') : null),
      (j.log || []).length ? h('details', { open: state.open.has(j.id), ontoggle: (e) => { e.target.open ? state.open.add(j.id) : state.open.delete(j.id); } },
        h('summary', {}, 'Activity'), j.log.map((l) => h('div', {}, `${new Date(l.t).toLocaleTimeString()}  ${l.msg}`))) : null);
  }));
}
async function refreshJobs() {
  try {
    const text = JSON.stringify(await api('/api/jobs'));
    if (text === state.lastJobs) return; // nothing changed: leave the page alone
    state.lastJobs = text; state.jobs = JSON.parse(text); renderJobs();
  } catch { /* the server may be restarting; try again on the next tick */ }
}

// ---------- dashboard ----------
async function refresh() {
  const s = await api('/api/state');
  state.conns = s.connections; state.configured = s.configured;
  renderPlatforms(); renderPages(); renderLibrary(s.library, s.dirs);
  return s;
}
async function startDashboard() {
  buildNicheSelect();
  try {
    const s = await refresh();
    state.settings = s.settings;
    fillOptions(s.settings);
    if (s.settings.platforms?.length) { state.selected = new Set(s.settings.platforms); renderPlatforms(); }
    if (s.settings.nichePreset) $('#nichePreset').value = s.settings.nichePreset;
    $('#nichePreset').onchange();
    $('#nicheCustom').value = s.settings.customNiche || '';
    $('#keywords').value = (s.settings.keywords || []).join(', ');
    renderPages();
  } catch (e) { toast(e.message, true); }

  const p = new URLSearchParams(location.search);
  if (p.get('connected')) toast('Account connected.');
  if (p.get('error')) toast(p.get('error'), true);
  if ([...p].length) history.replaceState({}, '', location.pathname);

  refreshJobs();
  setInterval(() => { if (!document.hidden) refreshJobs(); }, 2500);
}

function showAuthMessage(message, isErr = false) {
  const el = $('#authMessage');
  el.textContent = message;
  el.className = 'toast' + (isErr ? ' err' : '');
  el.hidden = !message;
}

function setAuthMode(mode) {
  const registering = mode === 'register';
  $('#loginForm').hidden = registering;
  $('#registerForm').hidden = !registering;
  $('#authTitle').textContent = registering ? 'Create your account' : 'Welcome back';
  $('#authIntro').textContent = registering ? 'Use your email to create a private Autopilot account.' : 'Sign in to manage your accounts and publishing runs.';
  showAuthMessage('');
}

async function activateApp() {
  const { user } = await api('/api/auth/me');
  $('#userEmail').textContent = user.email;
  $('#sessionBar').hidden = false;
  $('#auth').hidden = true;
  $('#app').hidden = false;
  await startDashboard();
}

async function acceptEmailConfirmation() {
  const params = new URLSearchParams(location.hash.slice(1));
  const accessToken = params.get('access_token');
  const refreshToken = params.get('refresh_token');
  if (accessToken || refreshToken) {
    history.replaceState({}, '', location.pathname + location.search);
    await api('/api/auth/session', { method: 'POST', json: { access_token: accessToken, refresh_token: refreshToken } });
  } else if (params.get('error_description')) {
    const message = params.get('error_description').replace(/\+/g, ' ');
    history.replaceState({}, '', location.pathname + location.search);
    throw new Error(message);
  }
}

$('#showRegister').onclick = () => setAuthMode('register');
$('#showLogin').onclick = () => setAuthMode('login');

async function submitAuth(event, mode) {
  event.preventDefault();
  const form = event.currentTarget;
  const button = form.querySelector('button[type="submit"]');
  const values = new FormData(form);
  button.disabled = true;
  showAuthMessage('');
  try {
    const result = await api(`/api/auth/${mode}`, {
      method: 'POST',
      json: { email: values.get('email'), password: values.get('password') },
    });
    if (mode === 'register' && result.confirmationRequired) {
      showAuthMessage('Check your inbox for a confirmation link. After confirming your email, return here to sign in.');
      return;
    }
    await activateApp();
  } catch (e) {
    showAuthMessage(e.message, true);
  } finally {
    button.disabled = false;
  }
}

$('#loginForm').addEventListener('submit', (e) => submitAuth(e, 'login'));
$('#registerForm').addEventListener('submit', (e) => submitAuth(e, 'register'));
$('#logout').onclick = async () => {
  try { await api('/api/auth/logout', { method: 'POST' }); location.reload(); }
  catch (e) { toast(e.message, true); }
};

(async function start() {
  try {
    await acceptEmailConfirmation();
    await activateApp();
  } catch (e) {
    $('#auth').hidden = false;
    $('#app').hidden = true;
    $('#sessionBar').hidden = true;
    if (e.status !== 401) showAuthMessage(e.message, true);
  }
})();
