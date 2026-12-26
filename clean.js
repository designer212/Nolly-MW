'use strict';
/* Turns raw YouTube titles/descriptions into tidy display text.
   Display only: movies.json is never modified, and search still sees the raw text. */
(function (root) {
  const SMALL = new Set(['a', 'an', 'and', 'as', 'at', 'be', 'but', 'by', 'for', 'from', 'in', 'is', 'of', 'on', 'or', 'the', 'to', 'vs', 'with']);
  const HASHTAG = /#[^\s#]+/g;
  // "... 2025 Latest Nollywood Full Movie", "| Nollywood Movies 2026 Latest Full Movies", etc.
  const BOILER = /[\s|,:\-–—]*\b(?:(?:19|20)\d\d\s+)?(?:latest|newest|nigerian|nollywood|nija\w*)\b[^|]*?\bmovies?\b.*$/i;
  const EPISODE = /\b(part|episode|final|finale|concluding|season)\b/i;

  const PLAIN = /\b(a|an|the|of|is|are|to|in|on|and|they|you|my|your|her|his|when|how|what|with|will|be)\b/i;

  const squash = (s) => s.replace(/\s+/g, ' ').replace(/^[\s|,:;.\-–—/]+|[\s|,:;\-–—/(]+$/g, '').trim();

  function titleCase(s) {
    const letters = s.replace(/[^a-z]/gi, '');
    const shouting = letters && letters.replace(/[^A-Z]/g, '').length / letters.length > 0.7;
    if (!shouting) return s;
    return s.toLowerCase().split(' ').map((w, i, all) =>
      i > 0 && i < all.length - 1 && SMALL.has(w) && !/[:.]$/.test(all[i - 1]) ? w : w.replace(/[a-z]/, (c) => c.toUpperCase())
    ).join(' ');
  }
  const sentenceCase = (s) => { const t = s.toLowerCase(); return t.charAt(0).toUpperCase() + t.slice(1); };

  // Removes promo text and splits into [main title, everything after the first separator]
  function split(raw) {
    let t = String(raw || '').replace(HASHTAG, ' ')
      .replace(/-?\s*ruth\s*kadiri\s*films\b/ig, ' ')
      .replace(/\(\s*(?:full movie|(?:newest\s*)?(?:19|20)\d\d(?:\s*movie)?)\s*\)/ig, ' | ')
      .replace(/\(\s*(?:19|20)\d\d\b/g, ' | ')
      .replace(BOILER, '');
    t = squash(t.replace(/\s+/g, ' '));
    const m = /\s*\|\s*|\s+[-–—]\s*|\s*[-–—]\s+/.exec(t);
    let main = m ? t.slice(0, m.index) : t, rest = m ? t.slice(m.index + m[0].length) : '';
    if (!rest) { // "ONCE UPON A VILLAGE 5 PROFIT LOSS ..." has no separator
      const n = /^(.*?\b\d{1,2})\s+((?:\S+\s+){2,}\S+)$/.exec(main);
      if (n) { main = n[1]; rest = n[2]; }
    }
    return [squash(main), squash(rest)];
  }

  const isList = (rest) => {
    const parts = rest.split(/[,/|]/).map((p) => p.trim()).filter(Boolean);
    return parts.length > 1 && parts.every((p) => p.split(/\s+/).length <= 4);
  };

  // Actor names learned from the neatly separated cast lists, used to read the unseparated ones
  function learnNames(titles) {
    const names = new Set();
    titles.forEach((raw) => {
      const rest = split(raw)[1];
      if (isList(rest)) rest.split(/[,/|]/).forEach((p) => { const n = squash(p); if (/^\S+(\s+\S+){1,2}$/.test(n)) names.add(n.toLowerCase()); });
    });
    return names;
  }

  function parseTitle(raw, names = new Set()) {
    let [main, rest] = split(raw);
    let cast = [], tagline = '';
    if (rest && /^\(?\s*part \d+\s*\)?$/i.test(rest) && main.endsWith(rest.replace(/\D/g, ''))) rest = '';
    if (rest) {
      const found = [...names].filter((n) => (' ' + rest.toLowerCase().replace(/\s+/g, ' ') + ' ').includes(' ' + n + ' '))
        .sort((a, b) => rest.toLowerCase().indexOf(a) - rest.toLowerCase().indexOf(b));
      if (isList(rest)) cast = rest.split(/[,/|]/).map(squash).filter(Boolean);
      else if (found.length) cast = found;
      else if (EPISODE.test(rest) && rest.split(' ').length <= 3) main += ': ' + rest;
      else if (PLAIN.test(rest) || rest.split(' ').length < 4) tagline = sentenceCase(rest.replace(/\s+([.!?])/g, '$1').replace(/\.$/, ''));
      // otherwise it is a run of names we cannot separate reliably, so leave it out
    }
    const nice = (n) => n.toLowerCase().replace(/(^|\s)([a-z])/g, (_, a, b) => a + b.toUpperCase());
    return { title: titleCase(main.replace(/\.+$/, '')) || 'Untitled', cast: cast.slice(0, 5).map(nice), tagline };
  }

  function cleanDescription(raw, title) {
    let d = String(raw || '')
      .replace(/https?:\/\/\S+/g, ' ')
      .replace(HASHTAG, ' ')
      .replace(/\bsubscribe\b[^.!?]*[.!?]?/ig, ' ')
      .replace(/\bif you (?:are|'re) looking for\b.*$/is, ' ')
      .replace(/\s+/g, ' ').trim();
    const [head] = split(d);
    // A description that only repeats the upload title says nothing
    if (d.length < 40 || /\bfull movies?\b/i.test(d.slice(0, 120)) && head.toLowerCase() === String(title).toLowerCase()) return '';
    if (!/[.!?…"”']$/.test(d)) { // cut off by the fetcher's length limit
      const end = Math.max(d.lastIndexOf('. '), d.lastIndexOf('! '), d.lastIndexOf('? '));
      d = end > 80 ? d.slice(0, end + 1) : d.replace(/\s+\S*$/, '') + '…';
    }
    return d;
  }

  const api = { parseTitle, cleanDescription, learnNames };
  if (typeof module !== 'undefined') module.exports = api; else root.Clean = api;
})(this);
