'use strict';
/* Nolly MW – vanilla JS front end. Data comes from movies.json only; no API key is used here. */
const CFG = { completeAt: 0.95, saveEveryMs: 10000, previewRows: 8 };
const GENRES = ['Drama', 'Romance', 'Comedy', 'Family', 'Village / Epic', 'Mystery'];
const $ = (s) => document.querySelector(s);

// ---- Safe localStorage helpers ----
const store = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } }
};
let watchlist = store.get('nmw.watchlist', []); if (!Array.isArray(watchlist)) watchlist = [];
let history = store.get('nmw.history', {}); if (typeof history !== 'object' || Array.isArray(history)) history = {};

let movies = [], byId = new Map();
const state = { q: '', genre: 'All Movies', sort: 'new', channel: '', year: '', min: 0, max: 0, expanded: new Set() };
let player = null, current = null, lastFocus = null, saveTimer = null, ytReady = null;

const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmtDur = (s) => { const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60); return h ? `${h}h ${m}m` : `${m}m`; };
const year = (m) => m.releaseYear || (m.publishedAt ? new Date(m.publishedAt).getFullYear() : '');
const toast = (t) => { const e = $('#toast'); e.textContent = t; e.classList.add('show'); clearTimeout(toast.t); toast.t = setTimeout(() => e.classList.remove('show'), 2000); };

// ---- Load & validate ----
async function load() {
  try {
    const r = await fetch('movies.json', { cache: 'no-cache' });
    if (!r.ok) throw new Error(r.status);
    const data = await r.json();
    if (!Array.isArray(data)) throw new Error('bad format');
    movies = data.filter((m) => m && m.videoId && m.title).map((m) => ({ genres: [], cast: [], keywords: [], duration: 0, ...m }));
    byId = new Map(movies.map((m) => [m.videoId, m]));
    watchlist = watchlist.filter((id) => byId.has(id));
    buildFilters(); hero(); render();
    $('#status').textContent = movies.length ? '' : 'No movies yet. Run the fetcher (see README) to populate movies.json.';
  } catch (e) {
    $('#status').textContent = 'Could not load movies. If running locally, use a local server rather than file://.';
  }
}

function buildFilters() {
  $('#genres').innerHTML = ['All Movies', ...GENRES, 'My Watchlist'].map((g) => `<button class="pill" data-g="${esc(g)}" aria-pressed="${g === state.genre}">${esc(g)}</button>`).join('');
  const chans = [...new Set(movies.map((m) => m.channelName).filter(Boolean))].sort();
  const yrs = [...new Set(movies.map(year).filter(Boolean))].sort((a, b) => b - a);
  $('#channel').innerHTML += chans.map((c) => `<option>${esc(c)}</option>`).join('');
  $('#year').innerHTML += yrs.map((y) => `<option>${y}</option>`).join('');
}

// ---- Hero: featured flag, else most viewed, else newest ----
function hero() {
  if (!movies.length) return;
  const m = movies.find((x) => x.featured) || [...movies].sort((a, b) => (b.viewCount || 0) - (a.viewCount || 0))[0];
  const h = $('#hero'); h.hidden = false; h.style.backgroundImage = `url(${thumbUrl(m, 'maxres')})`;
  h.innerHTML = `<div><h1>${esc(m.title)}</h1><p class="meta">${esc((m.genres || []).join(' · '))} · ${year(m)} · ${fmtDur(m.duration)} · ${esc(m.channelName)}</p><p>${esc(m.description)}</p>
  <div class="actions"><button class="btn" data-play="${m.videoId}">▶ Watch Now</button><button class="btn ghost" data-wl="${m.videoId}">${watchlist.includes(m.videoId) ? '✓ In Watchlist' : '+ Watchlist'}</button></div></div>`;
}
const thumbUrl = (m, q) => `https://img.youtube.com/vi/${m.videoId}/${q === 'maxres' ? 'maxresdefault' : 'hqdefault'}.jpg`;

// ---- Filtering / sorting ----
function filtered() {
  const q = state.q.toLowerCase();
  let list = movies.filter((m) => {
    if (state.genre === 'My Watchlist' && !watchlist.includes(m.videoId)) return false;
    if (!['All Movies', 'My Watchlist'].includes(state.genre) && !m.genres.includes(state.genre)) return false;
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
  const h = history[m.videoId]; const pct = h && !h.completed && m.duration ? Math.min(100, (h.position / m.duration) * 100) : 0;
  return `<article class="card" tabindex="0" role="button" data-open="${m.videoId}" aria-label="${esc(m.title)}">
  <div class="thumb"><img loading="lazy" src="${thumbUrl(m, 'maxres')}" alt="Thumbnail for ${esc(m.title)}" data-fb="1"><span class="badge">${fmtDur(m.duration)}</span>
  <button class="wl" data-wl="${m.videoId}" aria-pressed="${watchlist.includes(m.videoId)}" aria-label="Toggle watchlist for ${esc(m.title)}">${watchlist.includes(m.videoId) ? '★' : '☆'}</button></div>
  ${pct ? `<div class="progress" style="width:${pct}%"></div>` : ''}
  <div class="card-body"><h3>${esc(m.title)}</h3><small>${esc(m.genres.join(', '))} · ${year(m)}</small><small>${esc(m.channelName)}</small></div></article>`;
}

function section(id, title, list, limit) {
  if (!list.length) return '';
  const more = limit && list.length > limit; const shown = more && !state.expanded.has(id) ? list.slice(0, limit) : list;
  return `<section class="section"><h2>${esc(title)}${more ? `<button class="link" data-more="${id}">${state.expanded.has(id) ? 'See less' : 'See all'}</button>` : ''}</h2><div class="grid">${shown.map(card).join('')}</div></section>`;
}

function render() {
  const list = filtered(); $('#wlCount').textContent = watchlist.length;
  const box = $('#sections'); const searching = state.q || state.genre !== 'All Movies' || state.channel || state.year || state.min || state.max;
  let html = '';
  if (!list.length && movies.length) {
    html = `<div class="empty"><p>No movies match your filters.</p><button class="btn" data-reset="1">Clear search &amp; filters</button></div>`;
  } else if (searching) {
    html = section('results', `${list.length} result${list.length === 1 ? '' : 's'}`, list);
  } else {
    const cont = Object.entries(history).filter(([id, h]) => byId.has(id) && !h.completed && h.position > 5).sort((a, b) => b[1].updated - a[1].updated).map(([id]) => byId.get(id));
    const recent = [...movies].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
    html += section('cont', 'Continue Watching', cont, CFG.previewRows);
    html += section('wl', 'My Watchlist', watchlist.map((id) => byId.get(id)), CFG.previewRows);
    html += section('feat', 'Featured Movies', list.filter((m) => m.featured), CFG.previewRows);
    html += section('recent', 'Recently Added', recent.slice(0, 12));
    const names = { Drama: 'Nollywood Dramas', Romance: 'Romantic Movies', Comedy: 'Comedy', Family: 'Family Movies', 'Village / Epic': 'Village / Epic Movies', Mystery: 'Mystery and Suspense' };
    GENRES.forEach((g) => { html += section(g, names[g], list.filter((m) => m.genres.includes(g)), CFG.previewRows); });
  }
  box.innerHTML = html; $('#clearQ').hidden = !state.q;
}

// ---- Watchlist ----
function toggleWl(id) {
  const i = watchlist.indexOf(id); i >= 0 ? watchlist.splice(i, 1) : watchlist.push(id);
  store.set('nmw.watchlist', watchlist); toast(i >= 0 ? 'Removed from watchlist' : 'Saved to watchlist ✓');
  render(); hero(); if (current) updateModalWl();
}
const updateModalWl = () => { $('#mWl').textContent = watchlist.includes(current.videoId) ? '✓ In Watchlist' : '+ Watchlist'; };

// ---- Modal & YouTube player ----
function loadYT() {
  if (ytReady) return ytReady;
  ytReady = new Promise((res) => {
    if (window.YT && YT.Player) return res();
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script'); s.src = 'https://www.youtube.com/iframe_api'; document.head.appendChild(s);
  });
  return ytReady;
}

function openModal(id) {
  const m = byId.get(id); if (!m) return; current = m; lastFocus = document.activeElement;
  $('#mTitle').textContent = m.title; $('#mDesc').textContent = m.description || '';
  $('#mMeta').textContent = [m.genres.join(', '), `Published on YouTube ${m.publishedAt ? m.publishedAt.slice(0, 10) : ''}`, fmtDur(m.duration), m.channelName, m.viewCount ? `${m.viewCount.toLocaleString()} views` : ''].filter(Boolean).join(' · ');
  $('#mImg').hidden = false; $('#mImg').src = thumbUrl(m, 'maxres'); $('#mImg').alt = `Thumbnail for ${m.title}`;
  updateModalWl(); $('#modal').hidden = false; document.body.style.overflow = 'hidden'; $('#mClose').focus();
}

async function play() {
  const m = current; if (!m) return; $('#mImg').hidden = true;
  const start = history[m.videoId] && !history[m.videoId].completed ? Math.floor(history[m.videoId].position) : 0;
  await loadYT(); destroyPlayer();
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

function closeModal() {
  if (!current) return; saveProgress(); destroyPlayer(); $('#modal').hidden = true; document.body.style.overflow = '';
  current = null; render(); if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
}

// ---- Events (delegated) ----
document.addEventListener('click', (e) => {
  const t = e.target;
  const wl = t.closest('[data-wl]'); if (wl) { e.stopPropagation(); return toggleWl(wl.dataset.wl); }
  const pl = t.closest('[data-play]'); if (pl) { openModal(pl.dataset.play); return play(); }
  const op = t.closest('[data-open]'); if (op) return openModal(op.dataset.open);
  const g = t.closest('[data-g]'); if (g) { state.genre = g.dataset.g; document.querySelectorAll('.pill').forEach((p) => p.setAttribute('aria-pressed', p === g)); return render(); }
  const mo = t.closest('[data-more]'); if (mo) { const id = mo.dataset.more; state.expanded.has(id) ? state.expanded.delete(id) : state.expanded.add(id); return render(); }
  if (t.closest('[data-reset]') || t.id === 'clearQ') { Object.assign(state, { q: '', genre: 'All Movies', channel: '', year: '', min: 0, max: 0 }); $('#q').value = ''; $('#channel').value = ''; $('#year').value = ''; $('#minR').value = ''; $('#maxR').value = ''; document.querySelectorAll('.pill').forEach((p, i) => p.setAttribute('aria-pressed', i === 0)); return render(); }
  if (t.id === 'modal' || t.closest('#mClose')) return closeModal();
  if (t.id === 'mWatch') return play();
  if (t.id === 'mWl' && current) return toggleWl(current.videoId);
  if (t.id === 'navWatchlist') { e.preventDefault(); state.genre = 'My Watchlist'; document.querySelectorAll('.pill').forEach((p) => p.setAttribute('aria-pressed', p.dataset.g === 'My Watchlist')); render(); $('#explore').scrollIntoView(); }
  if (t.id === 'clearHistory') { history = {}; store.set('nmw.history', history); render(); toast('Watch history cleared'); }
  if (t.id === 'menuBtn') { const o = $('#menu').classList.toggle('open'); t.setAttribute('aria-expanded', o); }
  else if (t.closest('#menu a')) $('#menu').classList.remove('open');
});
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape') closeModal();
  if ((e.key === 'Enter' || e.key === ' ') && e.target.matches('.card')) { e.preventDefault(); openModal(e.target.dataset.open); }
  if (e.key === 'Tab' && current) { // keep focus inside modal
    const f = [...$('#modal').querySelectorAll('button,iframe,[tabindex="0"]')].filter((x) => !x.hidden); if (!f.length) return;
    if (e.shiftKey && document.activeElement === f[0]) { e.preventDefault(); f[f.length - 1].focus(); } else if (!e.shiftKey && document.activeElement === f[f.length - 1]) { e.preventDefault(); f[0].focus(); }
  }
});
// Thumbnail fallback: maxres -> hqdefault -> hide
document.addEventListener('error', (e) => {
  const i = e.target; if (i.tagName !== 'IMG') return;
  if (i.src.includes('maxresdefault')) i.src = i.src.replace('maxresdefault', 'hqdefault'); else i.style.visibility = 'hidden';
}, true);
// maxres returns a tiny 120px placeholder rather than an error when missing
document.addEventListener('load', (e) => { const i = e.target; if (i.tagName === 'IMG' && i.src.includes('maxresdefault') && i.naturalWidth <= 120) i.src = i.src.replace('maxresdefault', 'hqdefault'); }, true);

const debounce = (f, ms) => { let t; return (...a) => { clearTimeout(t); t = setTimeout(() => f(...a), ms); }; };
$('#q').addEventListener('input', debounce((e) => { state.q = e.target.value.trim(); render(); }, 200));
$('#sort').addEventListener('change', (e) => { state.sort = e.target.value; render(); });
$('#channel').addEventListener('change', (e) => { state.channel = e.target.value; render(); });
$('#year').addEventListener('change', (e) => { state.year = e.target.value; render(); });
$('#minR').addEventListener('input', debounce((e) => { state.min = +e.target.value || 0; render(); }, 300));
$('#maxR').addEventListener('input', debounce((e) => { state.max = +e.target.value || 0; render(); }, 300));
window.addEventListener('pagehide', saveProgress);

load();
