#!/usr/bin/env node
'use strict';
/**
 * Nolly MW fetcher. Node 18+, no dependencies.
 * Uses only channels.list, playlistItems.list and videos.list (never search.list).
 * Usage: YOUTUBE_API_KEY=xxxx node scripts/fetch-movies.js
 */
const fs = require('fs');
const path = require('path');
const KEY = process.env.YOUTUBE_API_KEY;
const OUT = path.join(__dirname, '..', 'movies.json');
const API = 'https://www.googleapis.com/youtube/v3';

// ---- CONFIG ----
// Add either a verified channelId (UC...) or a handle. Handles are resolved via
// channels.list?part=snippet&forHandle=HANDLE. The handles below are UNVERIFIED guesses:
// confirm each on youtube.com and replace with the channelId once verified.
// Check an ID with: channels.list?part=snippet&id=CHANNEL_ID
const CHANNELS = [
  { name: 'Ruth Kadiri', handle: 'RuthKadiri247' },
  { name: 'Uche Nancy TV', handle: 'UcheNancyTV' },
  { name: 'Omoni Oboli TV', handle: 'OmoniOboliTV' },
  { name: 'SceneOneTV', handle: 'SceneOneTV' },
  { name: 'IrokoTV', handle: 'IrokoTV' }
];
const MIN_DURATION_SECONDS = 45 * 60;
const MAX_VIDEOS_PER_CHANNEL = 150;
const EXCLUDED_IDS = [];
const EXCLUDED_KEYWORDS = ['action', 'gun', 'guns', 'mafia', 'assassin', 'assassination', 'war', 'shootout', 'gangster', 'violent', 'violence', 'bloodshed', 'armed robbery'];
const GENRE_KEYWORDS = {
  Drama: ['drama', 'emotional', 'family conflict', 'betrayal'],
  Romance: ['romance', 'love story', 'relationship', 'marriage'],
  Comedy: ['comedy', 'funny', 'hilarious'],
  Family: ['family', 'mother', 'father', 'children'],
  'Village / Epic': ['village', 'kingdom', 'traditional', 'palace', 'chieftain'],
  Mystery: ['mystery', 'secret', 'suspense', 'disappearance']
};

const stats = { channels: 0, discovered: 0, accepted: 0, rejected: 0, duplicates: 0 };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function api(endpoint, params, tries = 4) {
  const url = `${API}/${endpoint}?${new URLSearchParams({ ...params, key: KEY })}`;
  for (let i = 0; i < tries; i++) {
    try {
      const res = await fetch(url);
      if (res.ok) return await res.json();
      if (res.status === 403 || res.status === 400) { // quota / bad key: do not retry; never log the URL
        const b = await res.json().catch(() => ({}));
        throw Object.assign(new Error(`API ${res.status}: ${b.error?.message || 'request refused'}`), { fatal: true });
      }
      if (res.status < 500 && res.status !== 429) throw Object.assign(new Error(`HTTP ${res.status}`), { fatal: true });
    } catch (e) { if (e.fatal) throw e; }
    await sleep(1000 * 2 ** i); // exponential backoff
  }
  throw new Error(`Request to ${endpoint} failed after retries`);
}

const parseDuration = (iso) => { const m = /^P(?:(\d+)D)?T?(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso || ''); return m ? (+m[1] || 0) * 86400 + (+m[2] || 0) * 3600 + (+m[3] || 0) * 60 + (+m[4] || 0) : 0; };
const has = (text, w) => new RegExp(`\\b${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'i').test(text);

async function resolveChannel(c) {
  if (c.channelId) return c.channelId;
  const d = await api('channels', { part: 'snippet', forHandle: c.handle });
  if (!d.items?.length) throw new Error(`Handle @${c.handle} not found`);
  console.log(`  resolved @${c.handle} -> ${d.items[0].id} ("${d.items[0].snippet.title}") - verify this is the official channel`);
  return d.items[0].id;
}

async function uploadIds(channelId) {
  const playlist = 'UU' + channelId.slice(2); // uploads playlist transform
  const ids = []; let token;
  while (ids.length < MAX_VIDEOS_PER_CHANNEL) {
    const d = await api('playlistItems', { part: 'snippet', playlistId: playlist, maxResults: 50, ...(token && { pageToken: token }) });
    ids.push(...(d.items || []).map((i) => i.snippet?.resourceId?.videoId).filter(Boolean));
    token = d.nextPageToken; if (!token) break;
  }
  return ids.slice(0, MAX_VIDEOS_PER_CHANNEL);
}

function classify(text) {
  const g = Object.entries(GENRE_KEYWORDS).filter(([, ws]) => ws.some((w) => has(text, w))).map(([k]) => k);
  return g.length ? g : ['Drama']; // conservative fallback
}

function evaluate(v, existingIds) {
  const t = v.snippet || {}, id = v.id;
  const dur = parseDuration(v.contentDetails?.duration);
  if (EXCLUDED_IDS.includes(id)) return 'manually excluded';
  if (dur < MIN_DURATION_SECONDS) return 'too short';
  if (v.status?.embeddable !== true) return 'not embeddable';
  if (v.status?.privacyStatus !== 'public' || v.status?.uploadStatus !== 'processed') return 'not public';
  if (t.liveBroadcastContent && t.liveBroadcastContent !== 'none') return 'live/upcoming';
  const text = [t.title, t.description, ...(t.tags || [])].join(' ');
  const hit = EXCLUDED_KEYWORDS.filter((w) => has(text, w));
  // Require 2+ distinct hits, or a hit in the title/tags, to avoid flagging a stray word in a long description.
  const strong = EXCLUDED_KEYWORDS.some((w) => has([t.title, ...(t.tags || [])].join(' '), w));
  if (strong || hit.length >= 2) return `excluded keyword (${hit.join(', ')})`;
  return null;
}

function toRecord(v, channelName) {
  const t = v.snippet, text = [t.title, t.description, ...(t.tags || [])].join(' ');
  return {
    id: v.id, title: t.title, description: (t.description || '').split('\n').slice(0, 3).join(' ').slice(0, 400),
    videoId: v.id, channelId: t.channelId, channelName: t.channelTitle || channelName,
    thumbnail: `https://img.youtube.com/vi/${v.id}/maxresdefault.jpg`, publishedAt: t.publishedAt,
    releaseYear: new Date(t.publishedAt).getFullYear(), // YouTube publication year, not production year
    duration: parseDuration(v.contentDetails.duration), viewCount: v.statistics?.viewCount ? +v.statistics.viewCount : null,
    genres: classify(text), cast: [], keywords: (t.tags || []).slice(0, 10), featured: false, source: 'YouTube Official Embed'
  };
}

async function main() {
  if (!KEY) { console.error('Missing YOUTUBE_API_KEY environment variable.'); process.exit(1); }
  let existing = [];
  try { existing = JSON.parse(fs.readFileSync(OUT, 'utf8')); if (!Array.isArray(existing)) throw 0; } catch { console.warn('movies.json missing/invalid; starting empty'); }
  const map = new Map(existing.map((m) => [m.videoId, m]));
  let failures = 0;

  for (const c of CHANNELS) {
    console.log(`Channel: ${c.name}`);
    try {
      const cid = await resolveChannel(c);
      const ids = (await uploadIds(cid)); stats.channels++; stats.discovered += ids.length;
      for (let i = 0; i < ids.length; i += 50) {
        const d = await api('videos', { part: 'snippet,contentDetails,status,statistics', id: ids.slice(i, i + 50).join(',') });
        for (const v of d.items || []) {
          const why = evaluate(v);
          if (why) { stats.rejected++; continue; }
          const rec = toRecord(v, c.name);
          if (map.has(v.id)) {
            stats.duplicates++; const old = map.get(v.id);
            map.set(v.id, { ...old, ...rec, genres: old.manualGenres ? old.genres : rec.genres, featured: old.featured, cast: old.cast?.length ? old.cast : rec.cast }); // refresh metadata, keep curation
          } else { map.set(v.id, rec); stats.accepted++; }
        }
      }
    } catch (e) { failures++; console.error(`  ! ${c.name} skipped: ${e.message}`); if (/quota/i.test(e.message)) break; }
  }

  const out = [...map.values()].sort((a, b) => new Date(b.publishedAt) - new Date(a.publishedAt));
  if (failures === CHANNELS.length) { console.error('All channels failed; movies.json left untouched.'); process.exit(1); }
  const tmp = OUT + '.tmp'; fs.writeFileSync(tmp, JSON.stringify(out, null, 2) + '\n'); fs.renameSync(tmp, OUT); // atomic write
  console.log(`\nChannels processed: ${stats.channels}\nVideos discovered: ${stats.discovered}\nAccepted (new): ${stats.accepted}\nRejected: ${stats.rejected}\nDuplicates updated: ${stats.duplicates}\nTotal in dataset: ${out.length}`);
}
main().catch((e) => { console.error('Fatal:', e.message); process.exit(1); });
