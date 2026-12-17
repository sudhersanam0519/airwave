{
const $ = id => document.getElementById(id);
const audio = $('audio');

// Public Radio Browser API mirrors (free, no key, CORS enabled). Tried in order.
const HOSTS = [
  'https://de1.api.radio-browser.info',
  'https://nl1.api.radio-browser.info',
  'https://at1.api.radio-browser.info',
  'https://de2.api.radio-browser.info'
];

// A query can be a list: the lists are merged in order. Ad-free leads with SomaFM and Radio Paradise,
// listener-supported networks with no commercials, then stations that tag themselves commercial-free.
const AD_FREE_NOTE = 'No commercials: SomaFM and Radio Paradise are listener-supported, and the rest say they play no ads.';
const GENRES = [
  ['Ad-free', [{name: 'somafm'}, {name: 'radio paradise'}, {tag: 'commercial free'}, {tag: 'commercial-free'}, {tag: 'no ads'}, {tag: 'ad free'}], 160],
  ['Pop', {tag: 'pop'}, 330], ['Bollywood', {tag: 'bollywood'}, 20], ['Tamil', {language: 'tamil'}, 270],
  ['Hindi', {language: 'hindi'}, 30], ['Telugu', {language: 'telugu'}, 190], ['Malayalam', {language: 'malayalam'}, 150],
  ['Lo-fi', {tag: 'lofi'}, 250], ['Chill', {tag: 'chillout'}, 175], ['Hip hop', {tag: 'hip hop'}, 0],
  ['Rock', {tag: 'rock'}, 355], ['Jazz', {tag: 'jazz'}, 215], ['Classical', {tag: 'classical'}, 45],
  ['Electronic', {tag: 'electronic'}, 285], ['Devotional', {tag: 'devotional'}, 35], ['K-pop', {tag: 'kpop'}, 315],
  ['News & talk', {tag: 'news'}, 200]
];

const COUNTRIES = ['IN','US','GB','CA','AU','AE','SG','MY','LK','NZ','IE','DE','FR','ES','IT','NL','BR','MX','JP','KR','ZA','NG','SA','QA'];

const ICON = {
  play: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 5.5v13l10.5-6.5z" fill="currentColor"/></svg>',
  pause: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 5h3.6v14H7zM13.4 5H17v14h-3.6z" fill="currentColor"/></svg>',
  spin: '<svg viewBox="0 0 24 24" aria-hidden="true" class="spin"><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="2.4" stroke-dasharray="34 60" stroke-linecap="round"/></svg>',
  heart: '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 20.3s-7.6-4.6-7.6-10.3A4.3 4.3 0 0 1 12 7.4 4.3 4.3 0 0 1 19.6 10c0 5.7-7.6 10.3-7.6 10.3z" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linejoin="round"/></svg>'
};

const store = {
  get(k, d) { try { const v = localStorage.getItem('airwave.' + k); return v ? JSON.parse(v) : d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem('airwave.' + k, JSON.stringify(v)); } catch {} }
};

let regionName = c => c;
try { const dn = new Intl.DisplayNames(['en'], {type: 'region'}); regionName = c => dn.of(c) || c; } catch {}

let host = null;
let favs = store.get('favs', []);
let recent = store.get('recent', []);
let current = null, queue = [], state = 'idle';
const lists = {};

// ---------- data ----------
async function api(path, params = {}) {
  const qs = new URLSearchParams(params).toString();
  const order = host ? [host, ...HOSTS.filter(h => h !== host)] : HOSTS;
  let err;
  for (const h of order) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), 9000);
    try {
      const r = await fetch(h + path + (qs ? '?' + qs : ''), {signal: ctl.signal});
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const data = await r.json();
      host = h;
      return data;
    } catch (e) { err = e; } finally { clearTimeout(t); }
  }
  throw err;
}

// iPhone Safari plays MP3, AAC and HLS streams; only HTTPS streams work inside an HTTPS app.
const playable = s => s.url_resolved && s.url_resolved.startsWith('https://') &&
  (s.hls == 1 || /^(MP3|AAC|AAC\+)$/i.test(s.codec || ''));

// "90s-tamil-melodies" -> "90s Tamil Melodies"
const tidy = n => {
  n = (n || '').replace(/\s+/g, ' ').trim();
  if (!/\s/.test(n) && /[-_]/.test(n)) n = n.replace(/[-_]+/g, ' ').replace(/\b\p{Ll}/gu, c => c.toUpperCase());
  return n || 'Unnamed station';
};

function slim(s) {
  return {
    id: s.stationuuid,
    name: tidy(s.name),
    url: s.url_resolved,
    logo: /^https?:\/\//.test(s.favicon || '') ? s.favicon.replace(/^http:/, 'https:') : '',
    tags: (s.tags || '').split(',').map(t => t.trim()).filter(Boolean).slice(0, 3),
    country: /^[A-Z]{2}$/.test(s.countrycode || '') ? regionName(s.countrycode) : (s.country || ''),
    codec: s.codec || '',
    kbps: s.bitrate || 0
  };
}

async function search(params, limit = 40) {
  const raw = await api('/json/stations/search', {
    hidebroken: 'true', is_https: 'true', order: 'clickcount', reverse: 'true',
    limit: String(limit * 2), ...params
  });
  const seen = new Set(), out = [];
  for (const s of raw) {
    if (!playable(s)) continue;
    const key = (s.name || '').trim().toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(slim(s));
    if (out.length >= limit) break;
  }
  return out;
}

// ---------- rendering ----------
const esc = v => String(v).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const hue = s => [...s].reduce((a, c) => (a * 31 + c.charCodeAt(0)) % 360, 7);
const initials = n => n.replace(/[^\p{L}\p{N} ]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] || '').join('').toUpperCase() || 'FM';
const sub = s => [s.country, ...s.tags].filter(Boolean).join(' · ');
const isFav = id => favs.some(f => f.id === id);

const art = (s, cls = 'art') =>
  `<span class="${cls}" style="--h:${hue(s.name)}"><span>${esc(initials(s.name))}</span>` +
  (s.logo ? `<img src="${esc(s.logo)}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.remove()">` : '') + '</span>';

const row = (s, i) => {
  const f = isFav(s.id), on = current && current.id === s.id;
  return `<div class="row${on ? ' on' : ''}" data-id="${esc(s.id)}" data-i="${i}">` +
    `<button class="hit" data-act="play">${art(s)}<span class="meta"><span class="name">${esc(s.name)}</span><span class="sub">${esc(sub(s) || 'Live radio')}</span></span></button>` +
    `<button class="fav${f ? ' is' : ''}" data-act="fav" aria-label="Favourite ${esc(s.name)}" aria-pressed="${f}">${ICON.heart}</button></div>`;
};

const card = (s, i) =>
  `<button class="card${current && current.id === s.id ? ' on' : ''}" data-act="play" data-id="${esc(s.id)}" data-i="${i}">` +
  `${art(s, 'art big')}<span class="name">${esc(s.name)}</span><span class="sub">${esc(s.tags[0] || s.country || 'Live radio')}</span></button>`;

function render(id, items, kind = 'row', empty = '') {
  lists[id] = items;
  $(id).innerHTML = items.length ? items.map(kind === 'card' ? card : row).join('') : `<p class="empty">${esc(empty)}</p>`;
}
function loading(id, kind = 'row') {
  $(id).innerHTML = kind === 'card' ? '<span class="card sk"></span>'.repeat(5) : '<div class="row sk"></div>'.repeat(6);
}
function fail(id) {
  $(id).innerHTML = '<p class="empty">Can’t reach the radio directory. Check your connection and <button class="link" data-act="retry">try again</button>.</p>';
}

function markPlaying() {
  for (const el of document.querySelectorAll('[data-id]')) el.classList.toggle('on', !!current && el.dataset.id === current.id);
}
function refreshFavs() {
  for (const r of document.querySelectorAll('.row[data-id]')) {
    const f = isFav(r.dataset.id), b = r.querySelector('.fav');
    b.classList.toggle('is', f); b.setAttribute('aria-pressed', f);
  }
  if (current) { const f = isFav(current.id); $('bigFav').classList.toggle('is', f); $('bigFav').setAttribute('aria-pressed', f); }
  if (!$('view-library').hidden) renderLibrary();
}

let toastT = 0;
function toast(msg) {
  const t = $('toast');
  t.textContent = msg; t.classList.add('show');
  clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2800);
}

// ---------- views ----------
function show(v) {
  for (const el of document.querySelectorAll('.view')) el.hidden = el.id !== 'view-' + v;
  const tab = v === 'genre' ? 'home' : v;
  for (const b of document.querySelectorAll('.tabs button')) {
    if (b.dataset.view === tab) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
  }
  if (v === 'library') renderLibrary();
  window.scrollTo(0, 0);
}

function renderLibrary() {
  render('favs', favs, 'row', 'Tap the heart on any station to keep it here.');
  render('recent', recent, 'row', 'Stations you play will show up here.');
}

async function loadLocal() {
  const cc = $('country').value;
  store.set('country', cc);
  $('localTitle').textContent = 'Popular in ' + regionName(cc);
  loading('local', 'card');
  try { render('local', await search({countrycode: cc}, 20), 'card', 'No stations found for this country.'); }
  catch { fail('local'); }
}
async function loadTop() {
  loading('top');
  try { render('top', await search({}, 30)); } catch { fail('top'); }
}

let genreReq = 0;
async function openGenre(i) {
  const [label, q, h] = GENRES[i];
  $('genreTitle').textContent = label;
  $('genreNote').textContent = label === 'Ad-free' ? AD_FREE_NOTE : '';
  $('genreNote').hidden = label !== 'Ad-free';
  document.documentElement.style.setProperty('--now', h);
  show('genre');
  const n = ++genreReq;
  loading('genreList');
  try {
    const r = Array.isArray(q) ? await searchMany(q.map(p => [p, 40])) : await search(q, 60);
    if (n === genreReq) render('genreList', r.slice(0, 120), 'row', 'No stations found.');
  } catch { if (n === genreReq) fail('genreList'); }
}

// Runs several searches at once and merges them in order, without repeats. Fails only if all fail.
async function searchMany(queries) {
  const rs = await Promise.allSettled(queries.map(([p, limit]) => search(p, limit)));
  if (rs.every(r => r.status === 'rejected')) throw rs[0].reason;
  const ids = new Set(), names = new Set(), out = [];
  for (const r of rs) if (r.status === 'fulfilled') for (const s of r.value) {
    const key = s.name.toLowerCase();
    if (ids.has(s.id) || names.has(key)) continue;
    ids.add(s.id); names.add(key); out.push(s);
  }
  return out;
}

let searchReq = 0, searchT = 0;
async function runSearch() {
  const q = $('q').value.trim(), n = ++searchReq;
  if (q.length < 2) { $('results').innerHTML = ''; lists.results = []; $('searchHint').hidden = false; return; }
  $('searchHint').hidden = true;
  loading('results');
  const lq = q.toLowerCase();
  let out;
  try { out = await searchMany([[{name: q}, 30], [{tag: lq}, 30], [{language: lq}, 30], [{state: q}, 20]]); }
  catch { if (n === searchReq) fail('results'); return; }
  if (n !== searchReq) return;
  render('results', out.slice(0, 80), 'row', `No stations match “${q}”.`);
}

// ---------- playback ----------
function setState(s) {
  state = s;
  document.body.dataset.state = s;
  const icon = s === 'loading' ? ICON.spin : s === 'playing' ? ICON.pause : ICON.play;
  const label = s === 'playing' || s === 'loading' ? 'Pause' : 'Play';
  for (const id of ['miniPlay', 'bigPlay']) { $(id).innerHTML = icon; $(id).setAttribute('aria-label', label); }
  const q = current ? [current.kbps ? current.kbps + ' kbps' : '', current.codec].filter(Boolean).join(' ') : '';
  $('status').textContent = s === 'loading' ? 'Connecting…' : s === 'playing' ? 'Live' + (q ? ' · ' + q : '') :
    s === 'error' ? 'This station isn’t responding' : 'Paused';
  if ('mediaSession' in navigator) navigator.mediaSession.playbackState = s === 'playing' ? 'playing' : 'paused';
}

function start() {
  if (!current) return;
  audio.src = current.url;
  setState('loading');
  const p = audio.play();
  if (p) p.catch(e => {
    if (e.name === 'AbortError') return;
    if (e.name === 'NotAllowedError') return setState('paused');
    setState('error');
    toast(current.name + ' isn’t responding. Try another station.');
  });
}

function play(s, list) {
  if (current && current.id === s.id && state === 'playing') return openSheet();
  current = s;
  queue = list && list.length ? list : [s];
  recent = [s, ...recent.filter(r => r.id !== s.id)].slice(0, 25);
  store.set('recent', recent);
  start();
  api('/json/url/' + encodeURIComponent(s.id)).catch(() => {}); // counts the play in the public directory
  nowPlaying();
  markPlaying();
}

function toggle() {
  if (!current) return;
  if (state === 'playing' || state === 'loading') audio.pause();
  else start(); // live radio: reconnect so playback is live, not a stale buffer
}

function step(d) {
  if (!current || !queue.length) return;
  const i = queue.findIndex(s => s.id === current.id);
  play(queue[(i + d + queue.length) % queue.length], queue);
}

function nowPlaying() {
  const s = current;
  document.documentElement.style.setProperty('--now', hue(s.name));
  $('mini').hidden = false;
  $('miniArt').innerHTML = art(s);
  $('miniName').textContent = s.name;
  $('miniSub').textContent = sub(s) || 'Live radio';
  $('bigArt').innerHTML = art(s, 'art huge');
  $('bigName').textContent = s.name;
  $('bigSub').textContent = sub(s) || 'Live radio';
  $('bigFav').innerHTML = ICON.heart;
  refreshFavs();
  if ('mediaSession' in navigator && window.MediaMetadata) {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: s.name, artist: sub(s) || 'Live radio', album: 'Airwave',
      artwork: [{src: new URL('icons/icon-512.png', location.href).href, sizes: '512x512', type: 'image/png'}]
    });
  }
}

function toggleFav(s) {
  const was = isFav(s.id);
  favs = was ? favs.filter(f => f.id !== s.id) : [s, ...favs];
  store.set('favs', favs);
  refreshFavs();
  toast(was ? 'Removed from favourites' : 'Added to favourites');
}

// ---------- player sheet ----------
function openSheet() {
  if (!current) return;
  $('sheet').classList.add('open'); $('sheet').inert = false;
  setTimeout(() => $('down').focus(), 50);
}
function closeSheet() {
  $('sheet').classList.remove('open'); $('sheet').inert = true;
  $('miniOpen').focus();
}

// ---------- sleep timer ----------
const SLEEP = [0, 15, 30, 60, 90];
let sleepIdx = 0, sleepEnd = 0, sleepT = 0;
function tickSleep() {
  let left = sleepEnd ? Math.ceil((sleepEnd - Date.now()) / 60000) : 0;
  if (sleepEnd && left <= 0) { clearInterval(sleepT); sleepEnd = 0; sleepIdx = 0; left = 0; audio.pause(); toast('Sleep timer: radio stopped'); }
  $('sleepLbl').textContent = sleepEnd ? `Stops in ${left} min` : 'Sleep timer';
  $('sleep').classList.toggle('is', !!sleepEnd);
}
function cycleSleep() {
  sleepIdx = (sleepIdx + 1) % SLEEP.length;
  clearInterval(sleepT);
  const m = SLEEP[sleepIdx];
  sleepEnd = m ? Date.now() + m * 60000 : 0;
  if (m) sleepT = setInterval(tickSleep, 10000);
  tickSleep();
  toast(m ? `Radio will stop in ${m} minutes` : 'Sleep timer off');
}

// ---------- events ----------
audio.addEventListener('playing', () => setState('playing'));
audio.addEventListener('waiting', () => { if (!audio.paused) setState('loading'); });
audio.addEventListener('pause', () => { if (state !== 'error') setState('paused'); });
audio.addEventListener('error', () => {
  if (!audio.getAttribute('src') || !current) return;
  setState('error');
  toast(current.name + ' isn’t responding. Try another station.');
});

if ('mediaSession' in navigator) {
  const ms = navigator.mediaSession, on = (a, f) => { try { ms.setActionHandler(a, f); } catch {} };
  on('play', () => { if (state !== 'playing') start(); });
  on('pause', () => audio.pause());
  on('stop', () => audio.pause());
  on('nexttrack', () => step(1));
  on('previoustrack', () => step(-1));
}

document.addEventListener('click', e => {
  const b = e.target.closest('[data-act]');
  if (!b) return;
  const act = b.dataset.act;
  if (act === 'tab') return show(b.dataset.view);
  if (act === 'genre') return openGenre(+b.dataset.g);
  if (act === 'retry') return location.reload();
  const box = b.closest('.list,.cards'), item = b.closest('[data-i]');
  if (!box || !item) return;
  const s = (lists[box.id] || [])[+item.dataset.i];
  if (!s) return;
  if (act === 'play') play(s, lists[box.id]);
  if (act === 'fav') toggleFav(s);
});

$('miniPlay').addEventListener('click', toggle);
$('bigPlay').addEventListener('click', toggle);
$('miniOpen').addEventListener('click', openSheet);
$('down').addEventListener('click', closeSheet);
$('prev').addEventListener('click', () => step(-1));
$('next').addEventListener('click', () => step(1));
$('bigFav').addEventListener('click', () => current && toggleFav(current));
$('sleep').addEventListener('click', cycleSleep);
$('country').addEventListener('change', loadLocal);
$('q').addEventListener('input', () => { clearTimeout(searchT); searchT = setTimeout(runSearch, 400); });
$('searchForm').addEventListener('submit', e => { e.preventDefault(); clearTimeout(searchT); runSearch(); $('q').blur(); });
$('tipClose').addEventListener('click', () => { $('tip').hidden = true; store.set('tipDone', true); });
document.addEventListener('keydown', e => {
  if (e.key === 'Escape' && $('sheet').classList.contains('open')) closeSheet();
  if (e.key === ' ' && !/INPUT|SELECT|BUTTON/.test(document.activeElement.tagName) && current) { e.preventDefault(); toggle(); }
});

// ---------- start ----------
const hr = new Date().getHours();
$('greet').textContent = hr < 5 ? 'Late-night listening' : hr < 12 ? 'Good morning' : hr < 17 ? 'Good afternoon' : 'Good evening';

$('chips').innerHTML = GENRES.map(([label, , h], i) =>
  `<button class="chip" style="--h:${h}" data-act="genre" data-g="${i}">${esc(label)}</button>`).join('');

const localeCC = (navigator.languages || [navigator.language || ''])
  .map(l => (l.split('-')[1] || '').toUpperCase()).find(c => /^[A-Z]{2}$/.test(c));
const cc = store.get('country', localeCC || 'IN');
const codes = COUNTRIES.includes(cc) ? COUNTRIES : [cc, ...COUNTRIES];
$('country').innerHTML = codes.map(c => [c, regionName(c)]).sort((a, b) => a[1].localeCompare(b[1]))
  .map(([c, n]) => `<option value="${c}"${c === cc ? ' selected' : ''}>${esc(n)}</option>`).join('');

const ios = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
if (ios && !navigator.standalone && !store.get('tipDone', false)) $('tip').hidden = false;

setState('idle');
loadLocal();
loadTop();

if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  navigator.serviceWorker.register('sw.js').catch(() => {});
}
}
