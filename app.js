'use strict';
/* Nolly MW – vanilla JS front end. Data comes from movies.json only; no API key is used here.
   Title/description tidying lives in clean.js. */
const CFG = { completeAt: 0.95, saveEveryMs: 10000, rowLimit: 16, newDays: 7 };
const GENRES = ['Drama', 'Romance', 'Comedy', 'Family', 'Village / Epic', 'Mystery'];
const $ = (s) => document.querySelector(s);
const nav_ = window.history; // browser history; `history` below is the watch-progress map

// ---- Safe localStorage helpers ----
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
};
let watchlist = store.get('nmw.watchlist', []); if (!Array.isArray(watchlist)) watchlist = [];
let history = store.get('nmw.history', {}); if (typeof history !== 'object' || Array.isArray(history)) history = {};

let movies = [], byId = new Map();
const state = { q: '', sort: 'new', channel: '', year: '', min: 0, max: 0 };
const NAMES = { Drama: 'Nollywood Dramas', Romance: 'Romantic Movies', Comedy: 'Comedy', Family: 'Family Movies', 'Village / Epic': 'Village / Epic Movies', Mystery: 'Mystery and Suspense' };
const PAGES = ['about', 'contact', 'privacy'];
const icon = (n) => `<svg aria-hidden="true"><use href="#i-${n}"/></svg>`;
let player = null, current = null, lastFocus = null, saveTimer = null, ytReady = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
const year = (m) => m.releaseYear || (m.publishedAt ? new Date(m.publishedAt).getFullYear() : '');
const toast = (t) => { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), 2400); };

// ---- Load & validate ----
async function load() {
  try {
    const r = await fetch('movies.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    if (!Array.isArray(data)) throw new Error('bad format');
    movies = data.filter((m) => m && m.videoId && m.title).map((m) => ({ genres: [], cast: [], keywords: [], duration: 0, ...m }));
    const names = Clean.learnNames(movies.map((m) => m.title));
    movies.forEach((m) => {
      const t = Clean.parseTitle(m.title, names);
      m.view = { ...t, cast: m.cast.length ? m.cast : t.cast, description: Clean.cleanDescription(m.description, t.title) };
    });
    byId = new Map(movies.map((m) => [m.videoId, m]));
    if (movies.length) watchlist = watchlist.filter((id) => byId.has(id)); // an empty catalogue must not wipe My List
    buildFilters(); $('#status').innerHTML = ''; route();
  } catch (e) {
    $('#status').innerHTML = `<div class="empty"><img src="icons/icon.svg" alt=""><h2>Could not load movies</h2><p>Check your connection and try again.</p><button class="btn" data-retry>Try again</button></div>`;
  }
}

function buildFilters() {
  $('#genres').innerHTML = [['all', 'All Movies'], ...GENRES.map((g) => [g, g])]
    .map(([id, label]) => `<a href="#/browse/${encodeURIComponent(id)}" data-nav="#/browse/${encodeURIComponent(id)}">${esc(label)}</a>`).join('');
  const chans = [...new Set(movies.map((m) => m.channelName).filter(Boolean))].sort();
  const yrs = [...new Set(movies.map(year).filter(Boolean))].sort((a, b) => b - a);
  $('#channel').innerHTML = '<option value="">All channels</option>' + chans.map((c) => `<option>${esc(c)}</option>`).join('');
  $('#year').innerHTML = '<option value="">All years</option>' + yrs.map((y) => `<option>${esc(y)}</option>`).join('');
}

// ---- Hero: featured flag, else most viewed, else newest ----
function hero(show) {
  const h = $('#hero'); h.hidden = !show || !movies.length;
  if (h.hidden) return;
  const m = movies.find((x) => x.featured) || [...movies].sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))[0];
  const v = m.view, summary = v.description || v.tagline || (v.cast.length ? `Starring ${v.cast.join(', ')}` : '');
  h.innerHTML = `<img class="hero-img" src="${thumbUrl(m, 'maxres')}" alt="">
  <div class="hero-text"><p class="kicker">${m.featured ? 'Featured' : 'Most watched'}</p><h1>${esc(v.title)}</h1>${metaLine([year(m), fmtDur(m.duration), m.genres.join(', '), m.channelName])}
  ${summary ? `<p class="summary">${esc(summary)}</p>` : ''}
  <div class="actions"><button class="btn" data-play="${esc(m.videoId)}">${icon('play')}Play</button><button class="btn ghost" data-open="${esc(m.videoId)}">${icon('info')}More info</button></div></div>`;
}
const metaLine = (parts) => `<p class="meta">${parts.filter(Boolean).map((p) => `<span>${esc(p)}</span>`).join('')}</p>`;
const thumbUrl = (m, q) => `https://img.youtube.com/vi/${encodeURIComponent(m.videoId)}/${q === 'maxres' ? 'maxresdefault' : 'hqdefault'}.jpg`;

// ---- Filtering / sorting ----
function filtered() {
  const q = state.q.toLowerCase();
  const list = movies.filter((m) => {
    if (state.channel && m.channelName !== state.channel) return false;
    if (state.year && String(year(m)) !== state.year) return false;
    if (state.min && m.duration < state.min * 60) return false;
    if (state.max && m.duration > state.max * 60) return false;
    if (!q) return true;
    return [m.title, m.description, m.channelName, ...m.genres, ...m.cast, ...m.keywords].join(' ').toLowerCase().includes(q);
  });
  const s = {
    new: (a, b) => new Date(b.publishedAt) - new Date(a.publishedAt), old: (a, b) => new Date(a.publishedAt) - new Date(b.publishedAt),
    long: (a, b) => b.duration - a.duration, short: (a, b) => a.duration - b.duration, views: (a, b) => (b.viewCount || 0) - (a.viewCount || 0)
  }[state.sort];
  return list.sort(s);
}

// ---- Rendering ----
function card(m) {
  const id = esc(m.videoId), v = m.view, saved = watchlist.includes(m.videoId);
  const h = history[m.videoId]; const pct = h && !h.completed && m.duration ? Math.min(100, (h.position / m.duration) * 100) : 0;
  const isNew = Date.now() - new Date(m.publishedAt) < CFG.newDays * 864e5;
  const sub = v.cast.length ? v.cast.slice(0, 2).join(', ') : m.channelName;
  return `<article class="card"><button class="card-hit" data-open="${id}" aria-label="${esc(v.title)}, ${fmtDur(m.duration)}">
  <span class="thumb"><img loading="lazy" src="${thumbUrl(m, 'maxres')}" alt="">${isNew ? '<span class="new">NEW</span>' : ''}<span class="badge">${fmtDur(m.duration)}</span>${pct ? `<span class="progress" style="width:${pct}%"></span>` : ''}</span>
  <h3>${esc(v.title)}</h3><small>${esc([year(m), sub].filter(Boolean).join(' · '))}</small></button>
  <button class="wl" data-wl="${id}" aria-pressed="${saved}" aria-label="${saved ? 'Remove from' : 'Add to'} My List: ${esc(v.title)}">${icon(saved ? 'check' : 'plus')}</button></article>`;
}

function row(title, list, more) {
  if (!list.length) return '';
  return `<section class="section"><div class="section-head"><h2>${esc(title)}</h2>${more ? `<a href="${more}" data-nav="${more}">See all</a>` : ''}</div>
  <button class="arrow prev" data-scroll="-1" aria-label="Scroll left">${icon('left')}</button><div class="row">${list.slice(0, CFG.rowLimit).map(card).join('')}</div>
  <button class="arrow next" data-scroll="1" aria-label="Scroll right">${icon('right')}</button></section>`;
}

const emptyState = (title, text, action) => `<div class="empty"><img src="icons/icon.svg" alt=""><h2>${title}</h2><p>${text}</p>${action || ''}</div>`;
const grid = (title, list, none) => `<div class="head-page"><h1>${esc(title)}</h1><p>${list.length} movie${list.length === 1 ? '' : 's'}</p></div>` +
  (list.length ? `<div class="grid">${list.map(card).join('')}</div>` : none);

const hasFilters = () => state.q || state.channel || state.year || state.min || state.max || state.sort !== 'new';
const continueList = () => Object.entries(history).filter(([id, h]) => byId.has(id) && !h.completed && h.position > 5).sort((a, b) => b[1].updated - a[1].updated).map(([id]) => byId.get(id));

// The current screen comes from the URL hash: '', mylist, continue, browse/<genre>, about, contact, privacy
const currentRoute = () => { try { return decodeURIComponent(location.hash.replace(/^#\/?/, '')); } catch { return ''; } };

function render() {
  const r = currentRoute();
  $('#wlCount').textContent = watchlist.length;
  if (PAGES.includes(r)) return;
  const box = $('#sections'), list = filtered();
  const reset = '<button class="btn" data-reset>Clear search &amp; filters</button>';
  const browseAll = '<button class="btn" data-nav="#/">Browse movies</button>';
  let html = '', showHero = false;
  if (!movies.length) {
    html = emptyState('Movies are on the way', 'The catalogue is being filled. Please check back soon.');
  } else if (state.q) {
    html = grid(`Results for “${state.q}”`, list, emptyState('Nothing found', 'Try another title, actor or channel.', reset));
  } else if (r === 'mylist') {
    html = grid('My List', watchlist.map((id) => byId.get(id)), emptyState('Your list is empty', 'Tap + on any movie to save it here.', browseAll));
  } else if (r === 'continue') {
    html = grid('Continue Watching', continueList(), emptyState('Nothing in progress', 'Movies you start will appear here.', browseAll));
  } else if (r.startsWith('browse/')) {
    const g = r.slice(7);
    html = grid(g === 'all' ? 'All Movies' : NAMES[g] || g, g === 'all' ? list : list.filter((m) => m.genres.includes(g)), emptyState('No movies here yet', 'Try another category or clear your filters.', hasFilters() ? reset : browseAll));
  } else if (hasFilters()) {
    html = grid('Filtered movies', list, emptyState('No movies match your filters', 'Widen your choices and try again.', reset));
    if (list.length) html += `<p style="text-align:center">${reset}</p>`;
  } else {
    showHero = true;
    const recent = [...movies].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
    html += row('Continue Watching', continueList(), '#/continue');
    html += row('My List', watchlist.map((id) => byId.get(id)), '#/mylist');
    html += row('Featured Movies', list.filter((m) => m.featured));
    html += row('Recently Added', recent.slice(0, 12), '#/browse/all');
    GENRES.forEach((g) => { html += row(NAMES[g], list.filter((m) => m.genres.includes(g)), `#/browse/${encodeURIComponent(g)}`); });
  }
  hero(showHero); box.innerHTML = html;
}

// Switch between the movie screens and the information pages
function route() {
  const r = currentRoute(), isPage = PAGES.includes(r);
  $('#view-browse').hidden = isPage;
  PAGES.forEach((p) => { $(`#page-${p}`).hidden = p !== r; });
  render();
  const here = r ? '#/' + location.hash.replace(/^#\/?/, '') : '#/';
  document.querySelectorAll('[data-nav^="#/"]').forEach((a) => (a.dataset.nav === here ? a.setAttribute('aria-current', 'page') : a.removeAttribute('aria-current')));
  onScroll();
}

function clearSearch() { state.q = ''; $('#q').value = ''; document.body.classList.remove('searching'); }
function resetFilters() { Object.assign(state, { sort: 'new', channel: '', year: '', min: 0, max: 0 }); clearSearch(); $('#sort').value = 'new'; ['#channel', '#year', '#minR', '#maxR'].forEach((s) => { $(s).value = ''; }); }

// ---- Navigation: the phone's Back button closes the menu or movie first, like a native app ----
const overlayOpen = () => Boolean(current) || document.body.classList.contains('menu-open');
function go(hash) {
  clearSearch();
  const onOverlayEntry = nav_.state?.ov;
  closeOverlays();
  if (onOverlayEntry) nav_.replaceState(null, '', hash);
  else if ((location.hash || '#/') !== hash) nav_.pushState(null, '', hash);
  route(); window.scrollTo({ top: 0, behavior: 'instant' });
}
function closeOverlays() { closeDrawerUI(); closeModalUI(); }
function dismiss() { if (!overlayOpen()) return; if (nav_.state?.ov) nav_.back(); else closeOverlays(); }

function openDrawer() {
  lastFocus = document.activeElement; nav_.pushState({ ov: 'menu' }, '');
  document.body.classList.add('menu-open', 'lock'); $('#drawer').inert = false; $('#menuBtn').setAttribute('aria-expanded', 'true'); $('#drawerClose').focus({ preventScroll: true });
}
function closeDrawerUI() {
  if (!document.body.classList.contains('menu-open')) return;
  document.body.classList.remove('menu-open', 'lock'); $('#drawer').inert = true; $('#menuBtn').setAttribute('aria-expanded', 'false');
}
function openSearch() { document.body.classList.add('searching'); $('#q').focus(); }

// ---- Watchlist ----
function redraw() { // re-render without losing the scroll position
  const y = window.scrollY, rows = [...document.querySelectorAll('.row')].map((x) => x.scrollLeft);
  render(); document.querySelectorAll('.row').forEach((x, n) => { x.scrollLeft = rows[n] || 0; }); window.scrollTo({ top: y, behavior: 'instant' });
}
function toggleWl(id) {
  const i = watchlist.indexOf(id); i >= 0 ? watchlist.splice(i, 1) : watchlist.push(id);
  store.set('nmw.watchlist', watchlist); toast(i >= 0 ? 'Removed from My List' : 'Added to My List');
  redraw(); if (current) updateModalWl();
}
const updateModalWl = () => { const on = watchlist.includes(current.videoId); $('#mWl').innerHTML = `${icon(on ? 'check' : 'plus')}${on ? 'In My List' : 'My List'}`; };

// ---- Modal & YouTube player ----
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res, rej) => {
    if (window.YT && YT.Player) return res();
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api';
    s.onerror = () => { ytReady = null; s.remove(); rej(new Error('offline')); };
    document.head.appendChild(s);
  });
  return ytReady;
}

function openModal(id) {
  const m = byId.get(id); if (!m) return; current = m; lastFocus = document.activeElement;
  const v = m.view;
  $('#mTitle').textContent = v.title; $('#mTag').textContent = v.tagline; $('#mTag').hidden = !v.tagline;
  $('#mDesc').textContent = v.description; $('#mDesc').hidden = !v.description;
  const views = m.viewCount ? `${new Intl.NumberFormat('en', { notation: 'compact' }).format(m.viewCount)} views` : '';
  $('#mMeta').innerHTML = [year(m), fmtDur(m.duration), views].filter(Boolean).map((p) => `<span>${esc(p)}</span>`).join('');
  const date = m.publishedAt ? new Date(m.publishedAt).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' }) : '';
  $('#mInfo').innerHTML = [['Starring', v.cast.join(', ')], ['Genre', m.genres.join(', ')], ['Channel', m.channelName], ['On YouTube', date]]
    .filter(([, x]) => x).map(([k, x]) => `<dt>${k}</dt><dd>${esc(x)}</dd>`).join('');
  $('#mImg').hidden = false; $('#mImg').style.visibility = ''; $('#mImg').src = thumbUrl(m, 'maxres'); $('#mImg').alt = `Thumbnail for ${v.title}`;
  updateModalWl(); nav_.pushState({ ov: 'movie' }, ''); $('#modal').hidden = false; document.body.classList.add('lock'); $('.modal-box').scrollTop = 0; $('#mClose').focus({ preventScroll: true });
}

async function play() {
  const m = current; if (!m) return; $('#mImg').hidden = true;
  const start = history[m.videoId] && !history[m.videoId].completed ? Math.floor(history[m.videoId].position) : 0;
  try { await loadYT(); } catch { $('#mImg').hidden = false; return toast('You are offline. Connect to play this movie.'); }
  if (current !== m) return; // closed while the player was loading
  destroyPlayer();
  const host = document.createElement('div'); host.id = 'ytHost'; $('#player').appendChild(host);
  player = new YT.Player('ytHost', {
    videoId: m.videoId, width: '100%', height: '100%',
    playerVars: { autoplay: 1, start, rel: 0, playsinline: 1 }, // autoplay only after explicit click
    events: {
      onStateChange: (e) => { if (e.data === 1) startSaving(); else { saveProgress(); stopSaving(); } if (e.data === 0) markDone(); },
      onError: () => { toast('This video cannot be played here. Try watching it on YouTube.'); }
    }
  });
}
function saveProgress() {
  try {
    if (!player || !current || !player.getCurrentTime) return;
    const pos = player.getCurrentTime(), dur = player.getDuration() || current.duration;
    if (!(pos > 0)) return;
    history[current.videoId] = { position: pos, updated: Date.now(), completed: dur ? pos / dur >= CFG.completeAt : false };
    store.set('nmw.history', history);
  } catch { /* player cannot report position; playback continues */ }
}
const startSaving = () => { stopSaving(); saveTimer = setInterval(saveProgress, CFG.saveEveryMs); };
const stopSaving = () => { clearInterval(saveTimer); saveTimer = null; };
function markDone() { if (current) { history[current.videoId] = { position: 0, updated: Date.now(), completed: true }; store.set('nmw.history', history); } }
function destroyPlayer() { stopSaving(); if (player) { try { player.destroy(); } catch { } player = null; } $('#player').innerHTML = ''; }

function closeModalUI() {
  if (!current) return; saveProgress(); destroyPlayer(); $('#modal').hidden = true; document.body.classList.remove('lock');
  current = null; redraw();
}

// ---- Events (delegated) ----
document.addEventListener('click', (e) => {
  const t = e.target;
  const link = t.closest('[data-nav]'); if (link) { e.preventDefault(); return go(link.dataset.nav); }
  const wl = t.closest('[data-wl]'); if (wl) return toggleWl(wl.dataset.wl);
  const pl = t.closest('[data-play]'); if (pl) { openModal(pl.dataset.play); return play(); }
  const op = t.closest('[data-open]'); if (op) return openModal(op.dataset.open);
  const sc = t.closest('[data-scroll]'); if (sc) { const r = sc.parentElement.querySelector('.row'); return r.scrollBy({ left: sc.dataset.scroll * r.clientWidth * 0.9, behavior: 'smooth' }); }
  if (t.closest('[data-reset]')) { resetFilters(); dismiss(); return render(); }
  if (t.closest('[data-retry]')) return load();
  if (t.closest('#menuBtn, #tabMenu')) return openDrawer();
  if (t.closest('#drawerClose') || t.id === 'scrim') return dismiss();
  if (t.closest('#searchBtn, #tabSearch')) { if (PAGES.includes(currentRoute())) go('#/'); return openSearch(); }
  if (t.closest('#clearQ')) { clearSearch(); return render(); }
  if (t.closest('#applyFilters')) return go('#/');
  if (t.id === 'modal' || t.closest('#mClose')) return dismiss();
  if (t.closest('#mWatch')) return play();
  if (t.closest('#mWl') && current) return toggleWl(current.videoId);
  if (t.closest('#clearHistory')) { history = {}; store.set('nmw.history', history); render(); return toast('Watch history cleared'); }
  if (t.closest('#installBtn, #bannerInstall')) return install();
  if (t.closest('#bannerClose')) { store.set('nmw.installDismissed', true); $('#installBanner').hidden = true; }
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') { if (overlayOpen()) dismiss(); else if (document.body.classList.contains('searching')) { clearSearch(); render(); } }
  if (e.key === 'Tab' && current) { // keep focus inside modal
    const f = [...$('#modal').querySelectorAll('button,iframe,[tabindex="0"]')].filter((x) => !x.hidden); if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
window.addEventListener('popstate', () => {
  if (overlayOpen()) { closeOverlays(); if (lastFocus && document.contains(lastFocus)) lastFocus.focus({ preventScroll: true }); return; }
  clearSearch(); route(); window.scrollTo({ top: 0, behavior: 'instant' });
});
function onScroll() { $('#topbar').classList.toggle('solid', window.scrollY > 20 || $('#hero').hidden || PAGES.includes(currentRoute())); }
window.addEventListener('scroll', onScroll, { passive: true });

// ---- Right-click / long-press / drag blocker (a deterrent only) ----
document.addEventListener('contextmenu', (e) => e.preventDefault());
document.addEventListener('dragstart', (e) => e.preventDefault());

// Thumbnail fallback: maxres -> hqdefault -> hide
document.addEventListener('error', (e) => {
  const i = e.target; if (i.tagName !== 'IMG') return;
  if (i.src.includes('maxresdefault')) i.src = i.src.replace('maxresdefault', 'hqdefault'); else i.style.visibility = 'hidden';
}, true);
// maxres returns a tiny 120px placeholder rather than an error when missing
document.addEventListener('load', (e) => { const i = e.target; if (i.tagName === 'IMG' && i.src.includes('maxresdefault') && i.naturalWidth <= 120) i.src = i.src.replace('maxresdefault', 'hqdefault'); }, true);

const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
$('#q').addEventListener('input', debounce((e) => { state.q = e.target.value.trim(); render(); onScroll(); window.scrollTo({ top: 0, behavior: 'instant' }); }, 200));
$('#q').addEventListener('keydown', (e) => { if (e.key === 'Enter') e.target.blur(); });
$('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('#channel').addEventListener('change', (e) => { state.channel = e.target.value; render(); });
$('#year').addEventListener('change', (e) => { state.year = e.target.value; render(); });
$('#minR').addEventListener('input', debounce((e) => { state.min = +e.target.value || 0; render(); }, 300));
$('#maxR').addEventListener('input', debounce((e) => { state.max = +e.target.value || 0; render(); }, 300));
window.addEventListener('pagehide', saveProgress);

// ---- App install & offline support ----
let installPrompt = null;
const standalone = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
const isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent);
function offerInstall() { if (standalone) return; $('#installBtn').hidden = false; if (!store.get('nmw.installDismissed', false)) $('#installBanner').hidden = false; }
window.addEventListener('beforeinstallprompt', (e) => { e.preventDefault(); installPrompt = e; offerInstall(); });
window.addEventListener('appinstalled', () => { $('#installBtn').hidden = true; $('#installBanner').hidden = true; toast('Nolly MW installed'); });
async function install() {
  if (installPrompt) { installPrompt.prompt(); await installPrompt.userChoice; installPrompt = null; $('#installBanner').hidden = true; $('#installBtn').hidden = true; }
  else if (isIOS) toast('In Safari, tap Share, then “Add to Home Screen”.');
}
if (isIOS) offerInstall();

const online = () => { $('#offline').hidden = navigator.onLine; };
window.addEventListener('online', online); window.addEventListener('offline', online); online();
if ('serviceWorker' in navigator) window.addEventListener('load', () => navigator.serviceWorker.register('sw.js').catch(() => {}));

nav_.scrollRestoration = 'manual';
if (nav_.state?.ov) nav_.replaceState(null, '');
load();
