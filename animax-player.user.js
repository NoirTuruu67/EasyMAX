// ==UserScript==
// @name         EasyMAX
// @namespace    https://animax.mn/
// @version      7.1.1
// @description  Playmax one-click playback, automatic episode import, bookmarks and resume.
// @match        *://animax.mn/*
// @match        https://playmax.mn/*
// @match        https://www.playmax.mn/*
// @run-at       document-start
// @noframes
// @grant        none
// ==/UserScript==

(() => {
  'use strict';

  // The site may redirect to /landing or change the hash during navigation.
  // The @match rules select the sites; do not hide the button based on the route.
  const playmax = ['playmax.mn', 'www.playmax.mn'].includes(location.hostname);
  if (document.getElementById('easymax-player')?.shadowRoot?.querySelector('#launch')) return;
  const brand = playmax ? 'Playmax' : 'Animax';
  const STORAGE = 'animax_custom_episodes';
  const LAST = 'easymax_lastEpisodeKey';
  const POSITION = 'easymax_currentTime:';
  const THEME = 'easymax_theme';
  const STARS = 'easymax_favorites';

  function setting(key) {
    try { return localStorage.getItem(key); } catch { return null; }
  }

  const HLS_MODULE = 'https://cdn.jsdelivr.net/npm/hls.js@1.6.13/dist/hls.mjs';
  const DEFAULT_DESC = '<p>Тайлбар оруулаагүй байна.</p>';
  const clean = value => ['string', 'number'].includes(typeof value) ? String(value).trim() : '';

  // Keep genre metadata separate from episode numbers, release years and age tags.
  // Known public anime filters. Refresh these from the site's own navigation when available.
  const genreRoutes = new Map(Object.entries({
    'Адал явдал':74,'Романс':50,'Инээдэм':6,'Тулаант':4,'Фантази':10,'Драма':8,'Аймшиг':15,
    'Амьдралын хэв маяг':77,'Анимэйшн':70,'Арми':21,'Гэмт хэрэг':25,'Дуурайн элэглэх':24,'Зодоон':19,
    'Зомби':58,'Ид шид':18,'Нууцлаг':23,'Робот':20,'Сай-Фай':49,'Сансар':38,'Спорт':39,'Сургууль':75,
    'Сүпер хүч':40,'Тоглоом':11,'Түүхэн':14,'Хайр дурлал':55,'Харем':12,'Харийнхан':46,'Хөгжмийн':22,
    'Хүүхдийн':73,'Хятад':71,'Цус сорогч':42,'Цэргийн':76,'Чөтгөрүүд':7,'Шинжлэх ухаан':31,
    'Шоужо':33,'Шоужо ай':34,'Шоунэн':35,'Шоунэн ай':36,'Юүри':44,'Яаой':43,'1080 HD':72,'NON':79,'Tv Tokyo':78
  }));
  const genreKey = value => value.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
  const genresByKey = new Map([...genreRoutes.keys()].map(name => [genreKey(name), name]));
  const restricted = /эротик|18\s*\+|эччи|ecchi|hentai|adult|насанд хүрэгч/i;
  for (const [alias,label] of Object.entries({
    action:'Тулаант', adventure:'Адал явдал', comedy:'Инээдэм', drama:'Драма', horror:'Аймшиг',
    romance:'Романс', fantasy:'Фантази', music:'Хөгжмийн', sports:'Спорт', school:'Сургууль',
    mystery:'Нууцлаг', 'sci-fi':'Сай-Фай', 'science fiction':'Сай-Фай', 'slice of life':'Амьдралын хэв маяг',
    'хөгжим':'Хөгжмийн','цэрэг':'Цэргийн','аймшгийн':'Аймшиг','онцгой хүч':'Сүпер хүч',
    historical:'Түүхэн', psychological:'Сэтгэл зүй', isekai:'Исекай', 'хошин':'Инээдэм'
  })) genresByKey.set(alias,label);
  function readGenres(record) {
    const result = new Set();
    for (const field of ['genres','genre','categories','category','genre_name','category_name']) {
      const source = record?.[field];
      if (!source) continue;
      for (const item of (Array.isArray(source) ? source.slice(0,40) : [source])) {
        const value = typeof item === 'object' ? item?.name ?? item?.title ?? item?.label ?? item?.genre_name ?? item?.category_name : item;
        if (typeof value !== 'string' || value.length > 600) continue;
        for (const piece of value.split(/[,;|/]+/)) {
          const label = piece.normalize('NFKC').trim().replace(/\s+/g,' ');
          if (restricted.test(label) || (!/^\p{L}[\p{L}\p{M} .&'’-]{0,39}$/u.test(label) && label !== '1080 HD') ||
              /^(?:null|none|all|undefined|бүх анимэ|анимэ|anime)$/i.test(label)) continue;
          result.add(genresByKey.get(genreKey(label)) || label);
          if (result.size === 16) return [...result];
        }
      }
    }
    return [...result];
  }

  function timeToSec(value) {
    const time = clean(value);
    if (!/^\d+(?::\d{1,2}){0,2}(?:\.\d+)?$/.test(time)) return null;
    const parts = time.split(':').map(Number);
    if (parts.slice(1).some(n => n >= 60)) return null;
    const total = parts.reduce((sum, n) => sum * 60 + n, 0);
    return Number.isFinite(total) ? total : null;
  }

  function mediaUrl(value) {
    const url = clean(value);
    if (!/^(?:https?:\/\/|\/)/i.test(url)) return '';
    try {
      const parsed = new URL(url, location.origin);
      return /^https?:$/.test(parsed.protocol) ? parsed.href : '';
    } catch { return ''; }
  }

  function normalize(row, backupKey) {
    const number = row.number;
    const key = clean(row.path) || clean(backupKey) ||
      (clean(row.anime_id) && clean(row.anime_id) + '_' + clean(number));
    const backup = 'anime' in row && !('atitle' in row) && !('download_link' in row || 'vid1' in row || 'vid2' in row || 'vid3' in row);
    const url = mediaUrl(backup ? row.url : row.download_link);
    const values = backup ? [row.hls, ...(Array.isArray(row.alternates) ? row.alternates.slice(0, 2) : [])]
      : [row.vid3, row.vid2, row.vid1];
    const [hls, ...alternates] = [...new Set(values.map(mediaUrl).filter(value => value && value !== url))];
    if (!key || !clean(number) || !(url || hls)) return null;
    const name = clean(row.title);
    const label = 'Анги ' + clean(number);
    const genres = readGenres(row);
    return [key, {
      url, hls: hls || null,
      ...(backup && Number.isSafeInteger(row.addedAt) ? { addedAt:row.addedAt } : {}),
      ...(genres.length ? { genres } : {}),
      ...(alternates.length ? { alternates } : {}),
      anime: clean(backup ? row.anime : row.atitle) || 'Тодорхойгүй',
      number,
      title: backup ? name || label : label + (name ? ': ' + name : ''),
      desc: clean(backup ? row.desc : row.description) || DEFAULT_DESC,
      op: backup ? timeToSec(row.op) : timeToSec(row.op_start) ?? timeToSec(row.op_start_sec),
      ed: backup ? timeToSec(row.ed) : timeToSec(row.ed_start) ?? timeToSec(row.ed_start_sec)
    }];
  }

  // Read quoted DevTools strings as data. Never execute pasted JavaScript.
  function unquote(token) {
    const escapes = { n: '\n', r: '\r', t: '\t', b: '\b', f: '\f', v: '\v', 0: '\0' };
    return token.slice(1, -1).replace(/\\(u\{[\da-f]+\}|u[\da-f]{4}|x[\da-f]{2}|[\s\S])/gi,
      (_, code) => {
        if (code.length === 1) return escapes[code] ?? code;
        const n = parseInt(code.slice(1).replace(/[{}]/g, ''), 16);
        return n <= 0x10ffff ? String.fromCodePoint(n) : '\uFFFD';
      });
  }

  function* logRows(text) {
    // Ignore console labels, line numbers and array indices between fields.
    // Match whole strings first so HTML, punctuation and braces stay intact.
    const tokens = /[{}]|"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'|\x60(?:\\[\s\S]|[^\x60\\])*\x60|[a-z_$][\w$]*(?=\s*:)/gi;
    const colon = /\s*:\s*/y;
    const bare = /[^,\r\n}\]]+/y;
    const html = /<[^\r\n]*?>(?=[ \t]*(?:[,}\]\r\n]|$))/y;
    const fields = new Set(('path anime_id number download_link vid1 vid2 vid3 atitle title ' +
      'description op_start ed_start op_start_sec ed_start_sec url hls anime desc op ed genre genres category categories genre_name category_name').split(' '));
    const stack = [];
    let row = Object.create(null);
    let token;
    while ((token = tokens.exec(text))) {
      const word = token[0];
      if (word === '{') {
        stack.push(row);
        row = Object.create(null);
      } else if (word === '}') {
        if ('number' in row) yield row;
        row = stack.pop() || Object.create(null);
      } else {
        const key = /^["'\x60]/.test(word) ? unquote(word) : word;
        if (!fields.has(key)) continue;
        colon.lastIndex = tokens.lastIndex;
        if (!colon.test(text)) continue;
        const start = colon.lastIndex;
        if (text[start] === '[' && /^(genres?|categor(?:y|ies))$/.test(key)) {
          const end = text.indexOf(']',start);
          if (end !== -1 && end-start <= 1200) {
            const entries = text.slice(start+1,end).match(/"(?:\\[\s\S]|[^"\\])*"|'(?:\\[\s\S]|[^'\\])*'/g);
            if (entries) row[key] = entries.map(unquote);
            tokens.lastIndex = end+1;
          }
          continue;
        }
        if (text[start] === '{' || text[start] === '[') continue;
        let value;
        if (/["'\x60]/.test(text[start])) {
          tokens.lastIndex = start;
          const string = tokens.exec(text);
          if (!string || string.index !== start) break;
          value = unquote(string[0]);
        } else {
          bare.lastIndex = html.lastIndex = start;
          const match = (key === 'description' && html.exec(text)) || bare.exec(text);
          if (!match) continue;
          tokens.lastIndex = start + match[0].length;
          value = match[0].trim();
          if (/^(?:null|undefined|…)$/.test(value)) value = null;
          else if (key === 'number' && /^-?\d+(?:\.\d+)?$/.test(value)) value = Number(value);
        }
        // Expanded object logs may omit both braces and commas.
        if (key in row && 'number' in row) {
          yield row;
          row = Object.create(null);
        }
        row[key] = value;
      }
    }
    if ('number' in row) yield row;
  }

  function parseImport(input) {
    const records = new Map();
    let skipped = 0;
    function add(row, backupKey) {
      const entry = normalize(row, backupKey);
      if (entry) records.set(...entry);
      else skipped++;
    }
    let json;
    try { json = JSON.parse(input.trim()); } catch { /* Console output */ }
    if (json === undefined) {
      for (const row of logRows(input)) add(row);
    } else {
      // Also accept nested API results and our exported path-keyed registry.
      const pending = [[null, json]];
      while (pending.length) {
        const [key, value] = pending.pop();
        if (!value || typeof value !== 'object') continue;
        if (Array.isArray(value)) {
          for (let i = value.length - 1; i >= 0; i--) pending.push([null, value[i]]);
        } else if ('number' in value && (value.number === null || typeof value.number !== 'object')) {
          add(value, 'anime' in value && !('atitle' in value) ? key : null);
        } else {
          for (const pair of Object.entries(value).reverse()) pending.push(pair);
        }
      }
    }
    return { records, skipped };
  }

  function readLibrary() {
    const raw = localStorage.getItem(STORAGE);
    if (raw === null) return Object.create(null);
    const data = JSON.parse(raw);
    if (!data || Array.isArray(data) || typeof data !== 'object') throw new Error('Invalid library');
    const result = Object.create(null);
    for (const [key, row] of Object.entries(data)) {
      const entry = row && typeof row === 'object' && normalize(row, key);
      if (!entry) throw new Error('Invalid episode');
      result[key] = entry[1];
    }
    return result;
  }

  // Only formatting is reproduced. Original nodes and attributes stay inert.
  function showDescription(html) {
    const template = document.createElement('template');
    template.innerHTML = html;
    const safe = new Set(['P', 'BR', 'B', 'STRONG', 'I', 'EM', 'U', 'UL', 'OL', 'LI']);
    function copy(from, to, depth) {
      for (const node of from.childNodes) {
        if (node.nodeType === Node.TEXT_NODE) to.append(node.data);
        if (node.nodeType !== Node.ELEMENT_NODE || /^(script|style|iframe|object|svg)$/i.test(node.tagName)) continue;
        const dest = safe.has(node.tagName) ? document.createElement(node.tagName) : to;
        if (dest !== to) to.append(dest);
        if (depth < 40) copy(node, dest, depth + 1);
      }
    }
    description.replaceChildren();
    copy(template.content, description, 0);
  }


  function upsert(records) {
    const next = readLibrary();
    let added = 0, changed = false;
    const now = Date.now();
    for (const [key, record] of records) {
      const addedAt = next[key] ? next[key].addedAt : record.addedAt ?? now;
      const ep = {...record, ...(addedAt != null ? {addedAt} : {})};
      if (!(key in next)) added++;
      if (!ep.genres && next[key]?.anime === ep.anime && next[key].genres) ep.genres = next[key].genres;
      if (JSON.stringify(next[key]) !== JSON.stringify(ep)) changed = true;
      next[key] = ep;
    }
    if (changed) localStorage.setItem(STORAGE, JSON.stringify(next));
    return { added, changed, next };
  }

  // Shadow DOM isolates styles. A modal dialog keeps the original site intact.
  const host = document.createElement('div');
  host.id = 'easymax-player';
  host.style.cssText = 'all:initial!important;display:block!important;position:fixed!important;inset:0 auto auto 0!important;z-index:2147483647!important;pointer-events:none!important';
  const root = host.attachShadow({ mode: 'open' });
  root.innerHTML = `
    <style>
      :host,dialog {
        --bg:#0d0e14;--panel:#161820;--soft:#20222e;--edge:#363844;--text:#f6f6fa;--sub:#b3b6c8;
        --accent:#ff735e;--ink:#210d0c;--radius:14px;--side:min(382px,100vw);
        --font:Inter,"Segoe UI Variable Text","Segoe UI",system-ui,sans-serif;
        --ease:cubic-bezier(.2,.7,.2,1);--pad:max(5vw,(100vw - 1460px)/2);
      }
      [data-theme="linux"] {--bg:#101619;--panel:#152125;--soft:#203337;--edge:#385153;--accent:#66e1b6;--ink:#081918;--radius:6px}
      [data-theme="sakura"] {--bg:#1b101a;--panel:#2b1827;--soft:#3b2232;--edge:#664055;--accent:#ffa5c8;--sub:#dec0d4}
      [data-theme="dune"] {--bg:#1a1513;--panel:#28201c;--soft:#3c2e24;--edge:#665041;--accent:#ffc673;--sub:#ddc6b5;--radius:8px}
      [data-theme="aurora"] {--bg:#100f23;--panel:#201a3b;--soft:#2b2754;--edge:#514c7b;--accent:#bcabff;--sub:#c6c1df}
      [data-theme="glass"] {--bg:#edf0f8;--panel:#fff;--soft:#e6ebf5;--edge:#bac7db;--text:#12213e;--sub:#455573;
        --accent:#174fc1;--ink:white;--radius:21px;color-scheme:light}
      * {box-sizing:border-box}
      [hidden],#status:empty {display:none!important}
      dialog,#launch {pointer-events:auto;color:var(--text);font:15px/1.5 var(--font)}
      dialog {position:fixed;inset:0;width:100%;height:100%;max-width:none;max-height:none;overflow:hidden;
        background:#000;border:none;margin:0;padding:0;color-scheme:dark;overscroll-behavior:contain}
      dialog[data-theme="glass"] {color-scheme:light}
      dialog::backdrop {background:#000}
      button,input,select,textarea {font:inherit;color:inherit;border:0;background:none;min-width:0}
      button,select {cursor:pointer;touch-action:manipulation}
      button,.line,header,.tools,.tabs,.search,.palette,.pager,.transport,.series,.editor-head,#summary {display:flex;align-items:center;gap:10px}
      button {min-height:42px;justify-content:center;border-radius:10px;padding:8px 14px;font-weight:600;
        transition:background-color .18s,color .18s,transform .18s var(--ease)}
      button:hover {background:var(--soft)}
      button:active:not(:disabled) {transform:scale(.97)}
      button:disabled {opacity:.42;cursor:default}
      :focus-visible {outline:3px solid var(--accent);outline-offset:2px}
      input::placeholder,textarea::placeholder {color:var(--sub);opacity:.86}
      svg {width:20px;height:20px;flex:none;fill:none;stroke:currentColor;stroke-width:1.85;stroke-linecap:round;stroke-linejoin:round}
      h1,h2,h3,p {margin:0;overflow-wrap:anywhere}
      h2 {font-size:23px;line-height:1.3;letter-spacing:-.5px}
      kbd {font:500 12px var(--font);padding:2px 6px;border:1px solid currentColor;border-radius:5px;opacity:.8}
      .primary,#play-next,#toggle,#launch {background:var(--accent);color:var(--ink);font-weight:700}
      .primary:hover,#play-next:hover,#toggle:hover,#launch:hover {background:var(--accent);color:var(--ink);filter:brightness(1.07)}
      #launch {position:fixed;right:18px;bottom:max(74px,env(safe-area-inset-bottom));border-radius:28px;padding:12px 20px;box-shadow:0 5px 30px #0005}
      aside {position:fixed;inset:0;display:flex;flex-direction:column;background:var(--bg);color:var(--text);padding:env(safe-area-inset-top) 0 env(safe-area-inset-bottom)}
      header {flex:none;min-height:76px;padding:12px var(--pad);gap:16px;border-bottom:1px solid var(--edge)}
      #brand {padding:0;letter-spacing:-1.4px;font-size:25px;font-weight:850;gap:7px;line-height:1;background:none}
      #brand svg {height:33px;width:35px;stroke:none;color:var(--accent)}
      .palette {margin-left:auto;position:relative;color:var(--sub);gap:0}
      .palette svg {position:absolute;left:10px;pointer-events:none}
      #theme {padding:8px 3px 8px 38px;font-size:14px;min-height:44px;font-weight:600}
      option {background:var(--panel);color:var(--text)}
      #import-toggle {background:var(--soft);font-size:14px;min-height:42px}
      #import-toggle:hover {color:var(--accent)}
      #import-toggle svg {transition:transform .2s}
      .editing #import-toggle svg {transform:rotate(45deg)}
      #back,#close {width:44px;min-height:44px;color:var(--sub);padding:0}
      #back:hover,#close:hover {color:var(--text)}
      #body {overflow:auto;overscroll-behavior:contain;min-height:0;flex:1;scrollbar-width:thin;scrollbar-color:var(--edge) transparent;padding:24px var(--pad) 44px}
      #hero {position:relative;isolation:isolate;display:flex;align-items:center;padding:clamp(26px,4vw,68px);
        min-height:clamp(280px,min(29vw,42vh),480px);background:#171633;color:white;overflow:hidden;border-radius:calc(var(--radius) + 6px)}
      #art,#hero::after {position:absolute;inset:0;height:100%;width:100%;z-index:-2;object-fit:cover;object-position:70% 44%}
      #hero::after {content:"";z-index:-1;background:linear-gradient(90deg,#0c0d24e8 0%,#1010289e 33%,transparent 69%)}
      .caption {width:54%;text-shadow:0 2px 20px #0006}
      h1 {font-size:clamp(33px,4vw,68px);line-height:1.1;letter-spacing:-.042em;font-weight:780;text-wrap:balance;
        display:-webkit-box;-webkit-line-clamp:3;-webkit-box-orient:vertical;overflow:hidden}
      .caption p {font-size:clamp(15px,1.25vw,19px);margin-top:14px;color:#f2effb;max-width:420px;text-wrap:pretty}
      #hero-actions {margin-top:26px;flex-wrap:wrap}
      #hero-actions button {min-height:48px;padding:12px 23px}
      #episodes {background:#17162eaa;border:1px solid #ffffff5c;backdrop-filter:blur(10px)}
      #episodes:hover {background:#272440}
      #hero-actions :focus-visible {outline-color:white}
      #shelf,#import-panel {margin-top:28px}
      .editing #shelf,.has-data.editing #hero,.has-data.editing #dock,.fresh #import-toggle,
      .filtered #hero,.home #close,.home #dock,.home #browse,.home #open,.home #source {display:none}
      .home.filtered #shelf,.has-data.editing #import-panel {margin-top:0}
      @media(min-width:840px) {.home #shelf {margin-top:12px}}
      #status {display:block;color:var(--accent);font-size:14px;padding:14px 0 0;overflow-wrap:anywhere}
      #status.error {color:#ff9fa8}
      [data-theme=glass] #status.error {color:#a92445}
      .inputs {display:grid;grid-template-columns:1fr 1fr;align-items:stretch;gap:clamp(22px,4vw,68px);margin-top:20px}
      #file-label {cursor:pointer;display:flex;flex-direction:column;align-items:center;justify-content:center;gap:7px;
        min-height:200px;border:1.5px dashed color-mix(in srgb,var(--sub) 62%,transparent);border-radius:var(--radius);
        background:var(--panel);text-align:center;padding:24px;transition:background-color .18s}
      #file-label:focus-within,#file-label:hover,#import-panel.dragging #file-label {border-color:var(--accent);background:var(--soft)}
      #file-label:focus-within {outline:2px solid var(--accent);outline-offset:3px}
      #file-label svg {color:var(--accent);width:48px;height:48px;padding:10px;background:var(--soft);border-radius:50%;margin-bottom:6px}
      #file-label strong {font-size:16px;font-weight:600}
      #file-label small {color:var(--sub);font-size:13px}
      #file {position:absolute;width:1px;height:1px;clip-path:inset(50%)}
      .editor {min-width:0;display:flex;flex-direction:column;gap:12px}
      .editor-head {font-weight:650;justify-content:space-between}
      #sample {min-height:28px;font-size:14px;color:var(--accent);padding:3px 6px}
      #example,#paste {margin:0;border-radius:var(--radius);background:var(--panel);padding:16px;font:14px/1.6 Consolas,monospace;overflow-wrap:anywhere;white-space:pre-wrap}
      #paste {height:clamp(105px,14vh,200px);resize:vertical;min-height:96px;border:1px solid var(--edge);flex:auto}
      #add {align-self:flex-end;min-height:46px;padding-inline:22px}
      .fresh:not(.invalid) .manage {display:none}
      .manage {margin-top:24px;border-top:1px solid var(--edge);padding-top:12px;justify-content:space-between}
      .manage button,#actions button {color:var(--sub);font-size:14px}
      #clear:hover,#remove:hover {color:#ff8279}
      [data-theme=glass] #clear:hover,[data-theme=glass] #remove:hover {color:#9d1734}
      .tools {justify-content:space-between;gap:18px}
      .tabs {gap:8px}
      .tabs button {color:var(--sub);font-size:15px;padding-inline:18px;border-radius:24px;white-space:nowrap}
      .tabs button[aria-pressed=true] {color:var(--bg);background:var(--text)}
      .tabs button[aria-pressed=true]:focus-visible {outline-offset:1px}
      .tabs svg {width:17px;height:17px}
      .search {background:var(--panel);border:1px solid var(--edge);border-radius:12px;width:min(35vw,370px);color:var(--sub);padding:0 14px}
      .search:focus-within {border-color:var(--accent);box-shadow:0 0 0 2px color-mix(in srgb,var(--accent) 27%,transparent)}
      #query {flex:1;padding:11px 0;outline:0;color:var(--text);font-size:15px}
      #query::-webkit-search-cancel-button {display:none}
      #reset {padding:0;width:30px}
      #summary {padding:18px 0 12px;color:var(--sub);font-size:14px;justify-content:space-between}
      #source {color:var(--accent);font-size:12px}
      .genres {display:flex;flex-wrap:wrap;align-items:center;gap:7px;padding:12px 0 4px}
      .genres button,.genres select {background:var(--soft);color:var(--sub);font-size:13px;font-weight:600;
        padding:7px 12px;min-height:34px;line-height:1.35;border-radius:10px;gap:7px;max-width:100%}
      .genres button:hover,.genres select:hover {color:var(--text);box-shadow:inset 0 0 0 1px var(--accent)}
      .genres button[aria-pressed=true] {color:var(--bg);background:var(--accent)}
      .genres button[aria-expanded] {color:var(--accent);background:none}
      .genres button[aria-expanded=true] svg {transform:rotate(180deg)}
      .genres svg {width:15px;height:15px}
      .genres small {font-size:12px;opacity:.85;font-variant-numeric:tabular-nums}
      .genres select {margin-left:auto;max-width:100%;background:var(--panel);border:1px solid var(--edge)}
      .genres option {background:var(--panel);color:var(--text)}
      .genres .genre-list {display:contents}
      .viewing .genres {padding:5px 0;max-height:140px;overflow:auto;scrollbar-width:thin}
      .viewing .genres button,.viewing .genres select {min-height:32px;padding:6px 9px}
      @media(max-width:700px) {
        .genres {gap:5px;padding:6px 0 10px}
        .genres button,.genres select {min-height:38px;padding:7px 10px}
        .genres select {margin-left:0}
      }
      #library {display:grid;grid-template-columns:minmax(0,1fr);align-items:start}
      #library.split {grid-template-columns:minmax(300px,36%) minmax(0,1fr);gap:clamp(20px,3vw,62px)}
      #tray {position:sticky;top:0;background:var(--panel);border-radius:var(--radius);padding:clamp(18px,2vw,34px)}
      #tray h2 {margin-bottom:20px}
      #scroll,#tray {min-width:0}
      #empty {padding:36px 0;text-align:center;color:var(--sub)}
      .series {border-bottom:1px solid var(--edge);gap:0}
      .title {flex:1;text-align:left;justify-content:flex-start;gap:14px;padding:12px 8px;min-height:72px}
      .title span {flex:1;overflow-wrap:anywhere;font-size:16px;line-height:1.32}
      .title small {display:block;margin-top:5px;color:var(--sub);font-size:13px;font-weight:450}
      .cover {width:44px;height:48px;border-radius:9px;font-size:20px;display:grid;place-items:center;
        font-weight:750;flex:none;background:var(--tile);color:#fff;overflow:hidden}
      .title[aria-expanded=true],.star[aria-pressed=true],.star:hover {color:var(--accent)}
      .title[aria-expanded=true] {background:var(--panel)}
      .star {color:var(--sub);width:44px;height:44px}
      .star[aria-pressed=true] svg {fill:currentColor}
      .chevron {width:17px}
      .expanded {padding:16px 0}
      #tray .expanded {padding:0}
      .pager {margin-bottom:14px;justify-content:space-between;color:var(--sub);font-size:14px}
      .pager button,.jump {background:var(--soft);height:40px;padding:6px 12px;border-radius:9px}
      .jump {width:85px;color:var(--text)}
      .grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(56px,1fr));gap:9px}
      .grid button {position:relative;overflow:hidden;min-height:46px;background:var(--soft);padding:5px 2px;overflow-wrap:anywhere;font-variant-numeric:tabular-nums}
      .grid button:hover,.pager button:hover {box-shadow:inset 0 0 0 2px var(--accent)}
      .grid button[aria-current] {background:var(--accent);color:var(--ink)}
      .grid button[data-seen]::after {content:"";height:3px;position:absolute;left:0;bottom:0;background:currentColor;width:var(--seen)}
      .grid button[data-done]::after {content:"✓";position:absolute;top:0;right:3px;font-size:12px}
      #more {margin:16px auto}
      article {padding:20px 0 4px;overflow-wrap:anywhere}
      #anime,#desc {font-size:14px;color:var(--sub);margin:5px 0;line-height:1.6}
      #desc {max-height:145px;overflow:auto}
      #title {font-size:18px}
      #actions {margin:8px 0 0;justify-content:space-between}
      #actions button {padding:8px}
      .recent {display:grid;grid-template-columns:auto 1fr auto;width:100%;gap:5px 14px;text-align:left;padding:14px 6px}
      .recent .cover {grid-row:1/4}
      .recent span,.recent strong {overflow-wrap:anywhere}
      .recent small {grid-column:3;grid-row:1/3;color:var(--accent)}
      .recent span {color:var(--sub);font-size:14px;font-weight:400}
      .meter {height:4px;background:var(--edge);border-radius:5px;overflow:hidden}
      .meter i {display:block;height:100%;background:var(--accent);transform-origin:left}
      .recent .meter {grid-column:2/4}
      .home .history #groups {display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,310px),1fr));gap:18px}
      .home .history .recent {padding:20px;background:var(--panel)}
      .home .history .recent:hover {background:var(--soft)}

      video {position:fixed;inset:0;width:100%;height:100%;object-fit:contain;background:black}
      #open,#browse,#skip,#feedback,#upcoming {position:fixed;z-index:1}
      #open,#browse,#skip,#feedback button,#notice,#upcoming {background:#11121be0;color:#fff;border:1px solid #ffffff40;backdrop-filter:blur(16px)}
      #open,#browse {top:max(20px,env(safe-area-inset-top))}
      #open {right:20px}
      #browse {left:20px}
      #skip {bottom:max(92px,13%);right:4%;padding:12px 20px}
      #open:hover,#browse:hover,#skip:hover,#feedback button:hover {background:#353648}
      #feedback {top:14%;inset-inline:10px;display:grid;justify-items:center;gap:12px;pointer-events:none}
      #feedback .line {pointer-events:auto;justify-content:center;flex-wrap:wrap}
      #notice {max-width:min(94%,590px);padding:12px 20px;text-align:center;border-radius:12px}
      #upcoming {right:22px;bottom:84px;display:grid;gap:14px;border-radius:18px;padding:22px;width:min(340px,calc(100% - 44px))}
      #upcoming strong {overflow-wrap:anywhere;max-height:25vh;overflow:auto}
      #upcoming button {flex:1}
      .viewing.shown #open,.viewing.shown #browse,.idle #browse:not(:focus-visible) {display:none}
      .viewing aside {inset:0 auto 0 0;width:var(--side);visibility:hidden;transform:translateX(-100%);z-index:2;
        transition:transform .25s var(--ease),visibility 0s .25s;box-shadow:14px 0 50px #0005}
      .viewing.shown aside {visibility:visible;transform:none;transition-delay:0s}
      .viewing header {padding:10px 14px;gap:6px;min-height:64px}
      .viewing .palette,.viewing #back,.viewing #import-toggle,.viewing #hero {display:none}
      .home #to-home {display:none}
      .viewing .title,.viewing .star,.viewing .layout {scroll-margin-top:118px}
      .viewing #to-home {margin-left:auto;font-size:13px;padding-inline:4px;color:var(--sub)}
      .viewing #brand {font-size:19px}
      .viewing #brand svg {width:26px}
      .viewing .tools {box-shadow:0 1px var(--edge)}
      .viewing #summary {padding:10px 0}
      .home aside.has-data:not(.editing) #status:not(:empty) {position:fixed;bottom:24px;left:50%;z-index:5;
        padding:12px 20px;transform:translateX(-50%);border-radius:12px;background:var(--panel);border:1px solid var(--edge);box-shadow:0 6px 26px #0005;pointer-events:none}
      #hero-progress {width:min(100%,330px);height:4px;border-radius:5px;margin-top:16px;background:#ffffff40}
      #hero-progress i {display:block;height:100%;background:#fff;border-radius:inherit}
      #tray .series-heading {display:flex;gap:16px;align-items:center;justify-content:space-between;margin-bottom:16px}
      #tray .series-heading h2 {margin:0}
      .expanded>.layout {margin:0 0 12px auto}
      .layout {padding:8px;color:var(--sub);font-size:14px;flex:none;border:1px solid var(--edge)}
      .layout:hover {color:var(--text)}
      .grid.list {display:flex;flex-direction:column;gap:6px}
      .grid.list button {padding:13px 26px 13px 15px;justify-content:flex-start;text-align:left}
      .grid.list button[data-done]::after {right:12px;top:12px}
      @media(min-width:840px) {
        .home .tools {position:sticky;top:-24px;z-index:1;background:var(--bg);padding-block:16px;margin-bottom:-16px}
        .home .series,.home .grid button,.home .title,.home .star {scroll-margin-top:88px}
        .home .series,.home .title,.home .star {scroll-margin-bottom:6px}
        #tray {top:60px;max-height:calc(100dvh - 190px);overflow:auto;scrollbar-width:thin;scrollbar-color:var(--edge) transparent}
      }
      .viewing #body {padding:0 16px 16px}
      .viewing #shelf {margin:0}
      .viewing .tools {position:sticky;top:0;background:var(--bg);z-index:1;flex-direction:column;gap:9px;padding:12px 0}
      .viewing #summary {padding:0 0 7px}
      .viewing .search {width:100%}
      .viewing .title {padding-inline:3px;gap:9px}
      .viewing .title span {font-size:15px}
      .viewing .tabs,.viewing .pager {width:100%;gap:4px}
      .viewing .tabs button {flex:auto;padding:5px;font-size:13px;gap:5px}
      .viewing .series,.viewing .grid button {scroll-margin-top:126px}
      .viewing .jump {width:64px}
      .viewing .grid {grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}
      .viewing .chevron {transform:rotate(90deg)}
      .viewing [aria-expanded=true] .chevron {transform:rotate(-90deg)}
      #dock {padding:14px 18px 18px;background:var(--panel);border-top:1px solid var(--edge)}
      #now {padding:0;width:100%;font-size:14px;justify-content:space-between;min-height:30px}
      #now span {overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #clock {white-space:nowrap;color:var(--sub);font-variant-numeric:tabular-nums}
      #timeline {position:relative;padding:10px 0;min-height:24px}
      #seek {position:absolute;inset:0;width:100%;height:100%;opacity:0;margin:0;cursor:pointer}
      #timeline:focus-within {outline:2px solid var(--accent)}
      #seek-label {position:absolute;bottom:100%;background:var(--soft);transform:translateX(-50%);padding:3px 7px;border-radius:6px;font-size:12px}
      .transport {gap:4px;justify-content:space-between}
      .transport button,.transport select {min-height:44px;padding:6px;font-size:14px;gap:4px}
      .transport button {min-width:40px}
      #toggle {width:44px;border-radius:50%}
      #toggle svg {fill:currentColor}
      #autonext[aria-pressed=true] {background:var(--soft);color:var(--accent);outline:1px solid var(--accent)}
      @media(min-width:840px) {
        .viewing.shown video:not(:fullscreen) {width:calc(100% - var(--side));left:var(--side)}
        .viewing.shown #feedback {left:var(--side)}
      }
      @media(max-width:839px) {
        :host {--pad:20px}
        header {gap:10px}
        #hero {min-height:270px}
        #hero-actions button {padding:10px 14px}
        .tools {flex-direction:column-reverse;align-items:stretch;gap:12px}
        .search {width:100%}
        .tabs {justify-content:space-between}
        .tabs button {flex:auto;padding:8px 6px;font-size:14px}
        .title[aria-expanded=true] .chevron {transform:rotate(90deg)}
        .inputs {grid-template-columns:1fr;gap:16px}
        #file-label {min-height:145px;padding:14px}
        #add {width:100%}
        .viewing.shown #skip,.viewing.shown #upcoming {visibility:hidden}
      }
      @media(max-width:619px) {
        :host {--pad:16px}
        header {gap:5px;min-height:64px;padding-block:8px}
        #brand {font-size:21px;letter-spacing:-1px}
        #brand svg {width:28px}
        #theme {opacity:0;padding:0;width:44px}
        .palette:focus-within {outline:2px solid var(--accent);border-radius:8px}
        .palette {width:44px}
        #import-toggle {width:42px;padding:0}
        #import-toggle span {display:none}
        #body {padding-block:14px 28px}
        #hero {min-height:320px;padding:19px;align-items:end}
        #art {object-position:77% 50%}
        #hero::after {background:linear-gradient(0deg,#080b1cfc,#12112caa 42%,transparent 80%)}
        .caption {width:100%}
        .caption p {margin-top:9px;font-size:14px}
        h1 {font-size:30px;-webkit-line-clamp:2}
        #hero-actions {gap:7px;margin-top:17px}
        #hero-actions button {font-size:14px;min-height:44px;padding:10px}
        .tabs {gap:3px}
        .tabs button {font-size:13px;gap:4px;min-height:44px}
        #shelf,#import-panel {margin-top:20px}
        .grid {grid-template-columns:repeat(5,minmax(0,1fr));gap:7px}
        .manage button {font-size:13px;padding:6px}
        #open kbd,.tabs svg {display:none}
        #browse {left:10px}
        #open {right:10px}
      }
      @media(max-height:530px) {
        .viewing aside {overflow:auto}
        .viewing #body {overflow:visible;min-height:auto}
        .viewing .tools {position:static}
        .viewing #dock {order:-1;padding:8px 18px}
        #hero {min-height:230px}
      }
      @keyframes show {from {opacity:0;transform:translateY(6px)}}
      @media(prefers-reduced-motion:no-preference) {
        .home #hero,.expanded,#upcoming,#import-panel {animation:show .24s var(--ease)}
      }
      @media(prefers-reduced-motion:reduce) {* {animation:none!important;transition:none!important}}

      /* The site index and the manual player use separate data and controls. */
      .viewing #libraries,.online #hero,.online #shelf,.online #status,.online #import-panel,.online #import-toggle {display:none}
      #libraries,.pm-head,.pm-tools,#pm-stats,.pm-marks {display:flex;align-items:center;gap:12px}
      #libraries {gap:4px;margin-left:12px}
      #libraries button {font-size:14px;color:var(--sub);padding:6px 12px}
      #libraries button[aria-pressed=true] {background:var(--soft);color:var(--text)}
      .pm-head,.pm-tools,#pm-stats {justify-content:space-between;flex-wrap:wrap}
      .pm-head {margin:10px 0 24px}
      #pm h1 {font-size:clamp(28px,3.5vw,46px)}
      .pm-actions,.pm-actions label,#pm-episodes {display:flex;align-items:center;gap:10px;flex-wrap:wrap}
      .pm-actions label {font-weight:600;cursor:pointer;gap:6px}
      #pm-capture {accent-color:var(--accent);width:17px;height:17px}
      #pm-detail {margin-top:18px;background:var(--panel);padding:18px;border-radius:var(--radius);border:1px solid var(--edge)}
      #pm-name {font-size:20px;flex:1;min-width:0;overflow-wrap:anywhere}
      #pm-message {display:block;color:var(--sub);margin:6px 0}
      #pm-episodes:not(:empty) {margin:14px 0;max-height:30vh;overflow:auto}
      #pm-episodes button,#pm-site {background:var(--soft);min-width:46px}
      #pm-episodes button:hover,#pm-site:hover {color:var(--accent)}
      .pm-choose {margin-top:6px;font-size:13px;background:var(--soft);width:100%}
      .pm-show[aria-expanded=true] .pm-picture {outline:2px solid var(--accent);outline-offset:2px}
      #pm-sync {padding:12px 20px}
      #pm-sync.busy {background:var(--soft);color:var(--text);border:1px solid var(--accent)}
      .pm-tools {padding-block:12px;position:sticky;top:-24px;z-index:2;background:var(--bg)}
      #pm-search {padding:11px 0;outline:0;flex:1}
      #pm-stats,#pm-hint {color:var(--sub);font-size:14px;margin:8px 0}
      #pm-info {color:var(--accent)}
      #pm-grid {display:grid;grid-template-columns:repeat(auto-fill,minmax(156px,1fr));gap:26px 17px;margin-top:20px}
      .pm-card {min-width:0;position:relative;scroll-margin-top:155px}
      .pm-show {display:block;width:100%;padding:0;text-align:left;background:none;line-height:1.34}
      .pm-show:hover {background:none;color:var(--accent)}
      .pm-picture {display:grid;place-items:center;position:relative;overflow:hidden;border-radius:var(--radius);aspect-ratio:2/3;background:var(--soft)}
      .pm-picture .cover {width:100%;height:100%;font-size:48px}
      .pm-picture img {position:absolute;inset:0;width:100%;height:100%;object-fit:cover;transition:transform .24s var(--ease)}
      .pm-picture.ready {background:#11131b;isolation:isolate}
      .pm-picture.ready .cover {visibility:hidden}
      .pm-picture.wide::before {content:"";position:absolute;inset:-14%;background:var(--backdrop) center/cover;
        filter:blur(15px) brightness(.62) saturate(1.18);pointer-events:none}
      .pm-picture.wide img {object-fit:contain}
      .pm-picture img:not([data-loaded]),.cover img:not([data-loaded]) {opacity:0}
      .pm-show:hover img {transform:scale(1.035)}
      .pm-show strong {display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;margin-top:10px;font-size:15px;overflow-wrap:anywhere}
      .pm-show small {display:block;font-size:13px;color:var(--sub);margin-top:5px;font-weight:450}
      .pm-marks {position:absolute;right:6px;top:6px;gap:5px}
      .pm-marks button {color:#fff;background:#080a14dc;border:1px solid #fff3;width:40px;min-height:40px;border-radius:50%;padding:0}
      .pm-marks button:hover {background:#34394c}
      .pm-marks [aria-pressed=true] {color:#ffd47a}
      .pm-marks [aria-pressed=true] svg {fill:currentColor}
      .pm-marks button:focus-visible,.pm-show:focus-visible {outline-offset:1px;outline:3px solid var(--accent)}
      #pm-more {margin:28px auto;background:var(--soft)}
      @media(max-width:990px) {
        header {flex-wrap:wrap;row-gap:4px}
        #libraries {order:2;flex-basis:100%;margin:0}
        #libraries button {flex:1}
        .pm-tools {flex-direction:column-reverse;align-items:stretch}
        .pm-tools .search {width:100%}
        #pm-tabs {justify-content:start;overflow:auto;gap:4px}
        #pm-tabs button {font-size:13px;flex:1;padding:6px 10px}
        .pm-marks button {width:44px;min-height:44px}
      }
      @media(max-width:620px) {
        #pm-grid {grid-template-columns:repeat(2,minmax(0,1fr));gap:20px 12px}
        .pm-head {margin:0 0 10px}
        #pm-sync {font-size:13px;padding:8px 10px}
        .pm-tools {top:-14px}
        #pm-tabs {display:grid;grid-template-columns:1fr 1fr;gap:0}
        #pm-tabs button {min-height:36px}
        .pm-card {scroll-margin-top:174px}
        .pm-show strong {font-size:14px}
      }
      @media(max-height:550px) {.pm-tools {position:static}}
      /* EasyMAX desktop shell */
      :host([data-theme="cinema"]),dialog[data-theme="cinema"] {
        --bg:#090a0f;--panel:#101117;--soft:#1c1e27;--edge:#282a35;--text:#f3f5fb;--sub:#a7acbd;
        --accent:#a7caff;--ink:#08152a;--radius:13px
      }
      dialog {--pad:clamp(20px,3vw,54px);--ease:cubic-bezier(.16,1,.3,1);--bar:86px;--rail:clamp(206px,17vw,260px)}
      .compact {--rail:78px}
      .home aside {display:grid;grid-template-columns:var(--rail) minmax(0,1fr);grid-template-rows:auto minmax(0,1fr) auto}
      .home header {grid-column:1/-1;grid-row:1;min-height:64px;padding:9px 22px;gap:10px;flex-wrap:nowrap;background:var(--panel);position:relative;z-index:3}
      .home #brand {font-size:18px;letter-spacing:.18em;text-transform:uppercase;gap:10px;font-weight:780}
      .home #brand svg {width:26px;height:26px}
      #fold,#back,.home .palette {border-radius:50%;width:42px;padding:0}
      .home .palette {position:relative;background:var(--soft);height:42px}
      .home .palette svg {left:11px}
      .home #theme {opacity:0;width:42px;padding:0;min-height:42px}
      .home .palette:focus-within {outline:2px solid var(--accent)}
      .home #back {color:var(--sub)}
      .home #import-toggle {border-radius:24px;background:var(--soft);font-size:14px;gap:5px}
      .home #body {grid-row:2;grid-column:2;scroll-padding-block:18px;padding:clamp(20px,2.2vw,34px) var(--pad) 44px;background:var(--bg);min-width:0}
      .home #body>section {max-width:1600px;margin-inline:auto}
      .home #shelf {margin-top:4px}
      .home #shelf .shelf-tools:not(:has(button)) {display:none}
      .home #shelf .shelf-tools:not(:has(>.tabs)) {display:none}
      .home .pm-picture .cover {grid-area:1/1}
      .home .pm-picture img {grid-area:1/1}
      .home .pm-choose {min-height:30px}
      .home #mini-play {border:1px solid #fff4}
      .home[data-theme=glass] #mini #mini-main #mini-play {background:#174fc1}
      #top-search {position:absolute;width:min(40vw,610px);left:50%;transform:translateX(-50%)}
      #top-search .search {border-radius:30px;width:100%;background:color-mix(in srgb,var(--soft) 70%,var(--bg));border:1px solid var(--edge);padding-inline:16px;gap:12px}
      #top-search .search:focus-within {border-color:var(--accent);box-shadow:0 0 0 3px color-mix(in srgb,var(--accent) 13%,transparent)}
      #top-search input {height:42px;padding:0;min-width:0;flex:1}
      #top-search kbd {white-space:nowrap;border-color:color-mix(in srgb,var(--sub) 40%,transparent);opacity:1}
      aside.online #local-search,aside:not(.online) #online-search,.home .online #local-tabs,.home aside:not(.online) #pm-tabs,
      .home aside.editing:not(.online) :is(#local-tabs,#rail-label,#top-search,#mini),
      .viewing :is(#top-search,#fold,#mobile-nav,#rail,#mini),.home #mobile-nav:empty,.home .shelf-tools:empty {display:none}
      #rail {grid-column:1;grid-row:2/-1;position:relative;z-index:2;background:color-mix(in srgb,var(--panel) 78%,var(--bg));border-right:1px solid var(--edge);padding:22px 12px 14px;display:flex;flex-direction:column;overflow-y:auto;overflow-x:hidden;scrollbar-width:thin}
      #rail #libraries,#rail .tabs {margin:0;display:flex;flex-direction:column;align-items:stretch;gap:5px;flex-shrink:0}
      #rail #libraries[hidden] {display:none!important}
      #rail :is(#libraries,.tabs) button {position:relative;justify-content:start;gap:14px;min-height:46px;border-radius:11px;padding:8px 15px;font-size:15px;font-weight:530;color:var(--sub);white-space:nowrap;flex:none}
      #rail :is(#libraries,.tabs) button:hover {color:var(--text)}
      #rail :is(#libraries,.tabs) button[aria-pressed=true] {color:var(--text);background:color-mix(in srgb,var(--accent) 11%,var(--panel));font-weight:680}
      #rail :is(#libraries,.tabs) button[aria-pressed=true]::before {content:"";background:var(--accent);width:3px;height:21px;border-radius:4px;position:absolute;left:1px}
      #rail :is(#libraries,.tabs) button[aria-pressed=true] svg {color:var(--accent)}
      #rail svg {width:21px;height:21px;stroke-width:1.7}
      #rail-label {display:block;margin:32px 15px 13px;color:var(--sub);font-size:12px;font-weight:700;letter-spacing:.08em;text-transform:uppercase}
      #rail-foot {margin-top:auto}
      #rail button {overflow:hidden}
      #rail button[data-group="latest"] span {white-space:normal;text-align:left;line-height:1.25}
      #rail {min-width:0}
      #rail-label {white-space:nowrap}
      #rail button span,#rail-label {transition:opacity .14s .075s}
      .compact #rail button span,.compact #rail #rail-label {opacity:0;transition-delay:0s;transition-duration:.09s}
      #rail #keys {gap:14px;color:var(--sub);padding:10px 15px;width:100%;justify-content:start;font-size:14px;min-height:44px}
      #rail-foot {padding-top:14px;border-top:1px solid var(--edge)}
      #filters {margin-bottom:28px}
      #key-help {position:absolute;z-index:5;bottom:22px;left:calc(var(--rail) + 12px);width:360px;padding:15px 20px 20px;background:var(--panel);box-shadow:0 18px 60px #0006;border:1px solid var(--edge);border-radius:16px;max-height:85dvh;overflow:auto}
      #key-help p,#key-help .line {display:flex;align-items:center;justify-content:space-between;gap:12px}
      #key-help p {font-size:14px;color:var(--sub);margin-top:14px}
      #key-help kbd {color:var(--text);border-color:var(--edge);white-space:nowrap;background:var(--soft)}
      #key-help h2 {font-size:18px}
      .viewing #key-help {display:none}
      @media(min-width:900px) and (prefers-reduced-motion:no-preference) {
        .home aside {transition:grid-template-columns .28s cubic-bezier(.22,.75,.24,1)}
        .home aside.compact {transition-duration:.23s}
      }
      .home .pm-head {margin:0 0 4px;gap:12px}
      #pm h1 {font-size:clamp(26px,2.1vw,36px);letter-spacing:-.03em}
      .home #pm-sync {font-size:14px;min-height:42px;padding:8px 16px;border-radius:24px;color:var(--text);background:var(--soft);border:1px solid var(--edge)}
      #pm-sync svg {width:17px;color:var(--accent)}
      #pm-sync:hover {border-color:var(--accent)}
      .home #pm-stats {margin:0;gap:4px 14px}
      .home .pm-head label {font-weight:500;color:var(--sub);font-size:14px;gap:7px;padding:8px}
      #pm-capture {margin:0;cursor:pointer}
      #pm-found {color:var(--accent);font-variant-numeric:tabular-nums}
      .home .pm-tools {display:none}
      #pm-hint:empty,#pm-info:empty {display:none}
      #pm-hint {line-height:1.7;max-width:55ch}
      #pm.zero #pm-hint {padding:24px;background:var(--panel);border-radius:var(--radius);margin:30px auto;text-align:center}
      #pm-grid {grid-template-columns:repeat(auto-fill,minmax(clamp(145px,11vw,200px),1fr));gap:28px 19px;margin-top:24px}
      .pm-picture {aspect-ratio: .7;border:1px solid color-mix(in srgb,var(--text) 9%,transparent)}
      .pm-picture::after {content:"";position:absolute;inset:0;background:linear-gradient(transparent 63%,#040712b5);opacity:0;transition:opacity .2s}
      .pm-card:hover .pm-picture::after,.pm-card:focus-within .pm-picture::after {opacity:1}
      .pm-show strong {font-weight:680;letter-spacing:-.01em;margin-top:10px}
      .pm-show small {font-size:13px;margin-top:4px}
      .pm-choose {background:none;color:var(--sub);justify-content:start;padding:2px 0;gap:5px;font-size:13px;margin:2px 0 0;min-height:26px;width:auto}
      .pm-choose svg {width:15px;height:15px}
      .pm-choose:hover {color:var(--accent);background:none}
      .pm-marks button {min-height:36px;width:36px}
      .pm-marks svg {width:18px;height:18px}
      .pm-marks button[aria-pressed=true] {color:#a7caff}
      @media(hover:hover) and (pointer:fine) {
        .pm-marks button[aria-pressed=false] {opacity:0;transition:opacity .15s}
        .pm-card:is(:hover,:focus-within) .pm-marks button {opacity:1}
        .pm-show:after {content:"";position:absolute;width:42px;height:42px;border-radius:50%;left:50%;top:38%;transform:translate(-50%,-38%) scale(.83);opacity:0;background:#f8faffed url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'%3E%3Cpath d='M7 4v16l13-8z' fill='%23090a0f'/%3E%3C/svg%3E") center/22px no-repeat;transition:transform .21s var(--ease),opacity .16s;pointer-events:none}
        .pm-show:is(:hover,:focus-visible):after {opacity:1;transform:translate(-50%,-38%)}
      }
      .cover {background:var(--tile) center/cover no-repeat}
      .cover img {width:100%;height:100%;object-fit:cover;min-height:0;border-radius:inherit}
      .home #hero {border-radius:var(--radius);min-height:clamp(220px,19vw,320px);padding:clamp(25px,3vw,46px);background:#101121}
      .home .caption h1 {font-size:clamp(28px,3vw,54px);letter-spacing:-.028em;line-height:1.1;color:white}
      .home #hero-actions button {border-radius:26px;min-height:44px;font-size:15px;padding:10px 20px}
      .home #watch {background:#f5f7ff;color:#0d1223}
      .home #watch:hover {background:#dce7ff}
      .home #tray {border:1px solid var(--edge);top:0;max-height:none;padding:clamp(16px,1.8vw,32px)}
      .home #library.split {grid-template-columns:minmax(275px,34%) minmax(0,1fr);gap:clamp(20px,2vw,42px)}
      .home .series {border-bottom:0;margin-bottom:4px}
      .home #summary {padding:16px 0}
      .home .title[aria-expanded=true] {background:var(--soft)}
      .home #status:not(:empty) {z-index:6}
      .home aside.has-data:not(.editing) #status:not(:empty) {bottom:calc(var(--bar) + 14px)}
      #mini {grid-column:2;grid-row:3;background:color-mix(in srgb,var(--panel) 90%,var(--bg));border-top:1px solid var(--edge);display:grid;grid-template-columns:1fr minmax(190px,31%) 1fr;align-items:center;min-height:var(--bar);padding:8px var(--pad);gap:18px;z-index:1}
      #mini-title {padding:0;gap:14px;text-align:left;justify-content:start;max-width:100%;min-width:0;justify-self:start}
      #mini-title span {min-width:0}
      #mini-title:hover {color:var(--accent);background:none}
      #mini-title strong,#mini-title small {display:block;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
      #mini-title small {color:var(--sub);margin-top:3px;font-weight:450;font-size:13px}
      #mini-art {flex:none}
      #mini-art .cover {width:54px;height:54px}
      #mini-main .line {justify-content:center;gap:15px}
      #mini :is(#mini-options,#mini-main) button {padding:0;width:40px;min-height:40px;border-radius:50%}
      #mini #mini-main #mini-play {width:44px;min-height:44px;background:linear-gradient(130deg,color-mix(in srgb,var(--accent) 48%,white),var(--accent));color:var(--ink);box-shadow:0 3px 12px #0003}
      #mini-play svg,#mini-star[aria-pressed=true] svg {fill:currentColor}
      #mini-star[aria-pressed=true] {color:var(--accent)}
      #mini-progress {display:flex;align-items:center;gap:12px;font-size:11px;color:var(--sub);font-variant-numeric:tabular-nums;margin-top:4px}
      #mini-line {height:4px;flex:1;border-radius:5px;background:var(--edge)}
      #mini-line i {display:block;border-radius:5px;height:100%;background:var(--accent)}
      #mini-options {justify-content:end;gap:6px}
      #volume {height:5px;cursor:pointer;accent-color:var(--accent);width:clamp(60px,7vw,108px);margin-right:6px}
      @media(max-width:1100px) {#volume {display:none}.home #import-toggle span {display:none}}
      @media(max-width:899px) {
        dialog {--pad:20px;--bar:74px}
        .home aside {display:flex}
        #fold,#rail,#key-help,.home #mobile-nav:has([hidden]),.home .shelf-tools:empty {display:none}
        .home #body {width:100%;padding-top:16px}
        .home #mobile-nav {padding:4px var(--pad);background:var(--panel);border-bottom:1px solid var(--edge)}
        .home #libraries {margin:0}
        .home #libraries button {flex:1;gap:8px;min-height:42px}
        .home #libraries svg {width:18px}
        .home .pm-tools,.home .shelf-tools:not(:empty) {display:block;position:static;padding:12px 0;margin:0}
        .home .pm-tools #pm-tabs {display:flex;gap:4px;justify-content:stretch;flex-wrap:wrap}
        .home .tabs button {padding:6px 10px;font-size:14px;min-height:42px;flex:1}
        .home header {min-height:58px;padding:8px 14px;gap:6px}
        .home #brand {font-size:15px;gap:5px;letter-spacing:.1em}
        #top-search {width:38vw}
        #top-search kbd {display:none}
        #mini {flex:none;grid-template-columns:1fr auto 1fr;padding-block:6px}
        #mini-art .cover {width:43px;height:43px}
        #mini-title {gap:9px}
        #mini-main .line {gap:6px}
        #mini-options {gap:0}
        .pm-marks button {min-height:44px;width:44px}
        .pm-choose {min-height:42px}
      }
      @media(max-width:680px) {
        dialog {--pad:15px;--bar:66px}
        .home header {flex-wrap:wrap;padding:6px var(--pad) 10px}
        #top-search {position:static;flex-basis:100%;transform:none;order:4}
        #top-search .search {padding-inline:14px}
        #top-search .search input {height:40px}
        .home #hero {min-height:244px;align-items:end;padding:20px}
        #art {object-position:76% 50%}
        #hero::after {background:linear-gradient(0deg,#080b1cfa,#14162daa 48%,transparent 94%)}
        .caption {width:100%}
        .home #hero-actions {gap:8px;margin-top:14px}
        .home #hero-actions button {font-size:14px;padding:8px 13px}
        .home .pm-head {gap:6px;flex-wrap:wrap}
        .home .pm-head .pm-actions {gap:4px;width:100%;justify-content:space-between}
        .home .pm-head label {padding-inline:0;font-size:13px}
        .home #pm-sync {padding-inline:12px;font-size:13px}
        .home #pm-tabs button {font-size:13px;padding:6px}
        .home #pm-grid {grid-template-columns:repeat(2,minmax(0,1fr));gap:15px 12px;margin-top:14px}
        .home .tabs svg,#mini-progress,#mini-options #mini-mute,#mini-options #mini-star,#mini-main .line #mini-prev {display:none}
        #mini {grid-template-columns:minmax(0,1fr) auto auto;gap:4px}
        #mini-main .line {gap:2px}
        #mini-title {font-size:14px}
        #mini-title small {font-size:12px}
        #mini-main {flex:none}
        #mini-title .cover {height:40px;width:40px}
        .home .tabs button {font-size:13px;padding-inline:6px}
        .home #pm-tabs {gap:4px}
        .home #pm-tabs button span {white-space:normal}
      }
      @media(max-width:390px) {.home #pm-tabs button {flex-basis:38%} #mini #mini-next {display:none}}
      @media(prefers-reduced-motion:no-preference) {
        #pm-detail:not([hidden]) {transform-origin:top;animation:unfold .24s var(--ease)}
        #rail button[aria-pressed=true]::before {animation:mark-in .18s var(--ease)}
        @keyframes unfold {from {opacity:.4;clip-path:inset(0 0 65% round 12px)}to {opacity:1;clip-path:inset(0 round 12px)}}
        @keyframes mark-in {from {transform:scaleY(.25)}}
      }
      @media(prefers-reduced-motion:reduce) {*,*::before,*::after {transition:none!important;animation:none!important;scroll-behavior:auto!important}}
    </style>
    <button id="launch" title="EasyMAX · Alt+Shift+E" aria-label="EasyMAX Player Mode">
      <svg viewBox="0 0 24 24"><path d="M6 3v18l15-9z" fill="currentColor"/></svg>
      EasyMAX
    </button>
    <dialog aria-label="EasyMAX Player Mode" lang="mn">
    <video controls autoplay playsinline hidden></video>
    <div id="feedback">
      <div id="notice" role="status" hidden></div>
      <div class="line">
        <button id="retry" hidden>Дахин оролдох</button>
        <button id="site-video" hidden>Сайтын видеог үргэлжлүүлэх</button>
      </div>
    </div>
    <section id="upcoming" hidden aria-label="Дараагийн анги">
      <small id="end-label" aria-live="polite"></small>
      <strong id="end-title"></strong>
      <div class="line">
        <button id="play-next">Үзэх</button>
        <button id="cancel-next">Болих</button>
      </div>
    </section>
    <button id="skip" hidden>Алгасах (S) <svg viewBox="0 0 24 24"><path d="M5 4l12 8-12 8zM20 4v16"/></svg></button>
    <button id="browse"><svg viewBox="0 0 24 24"><path d="m10 5-7 7 7 7M3 12h18"/></svg>Миний сан</button>
    <button id="open" title="Ангиуд (M)"><svg viewBox="0 0 24 24"><path d="m3 5 5 3-5 3zM11 8h10M3 16h18"/></svg>Ангиуд <kbd>M</kbd></button>
    <aside aria-label="EasyMAX" inert>
      <header>
        <button id="fold" aria-controls="rail"></button>
        <div id="top-search"></div>
        <button id="brand" aria-label="EasyMAX · Миний сан">
          <svg viewBox="0 0 40 36"><path fill="currentColor" d="M4 4Q5-1 10 2L35 15Q40 18 35 21L10 34Q5 37 4 32L4 24H18L25 18 18 12H4ZM2 15H16L19 18 16 21H2Z"/></svg>EasyMAX
        </button>
        <nav id="libraries" aria-label="Эх сурвалж" hidden>
          <button id="pm-tab" aria-pressed="false">Playmax</button>
          <button id="local-tab" aria-pressed="true">Миний сан</button>
        </nav>
        <label class="palette" title="Загвар сонгох">
          <svg viewBox="0 0 24 24"><path d="M12 3a9 9 0 0 0 0 18c6 0-2-6 4-6 8 0 6-12-4-12Z"/><circle cx="7" cy="12" r=".8"/><circle cx="10" cy="8" r=".8"/><circle cx="15" cy="8" r=".8"/></svg>
          <select id="theme" aria-label="Загвар" title="Загвар сонгох">
            <option value="cinema">Cinema</option><option value="linux">Linux Night</option><option value="glass">Apple Glass</option>
            <option value="sakura">Sakura</option><option value="dune">Dune</option><option value="aurora">Aurora</option>
          </select>
        </label>
        <button id="import-toggle" aria-controls="import-panel">
          <svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg><span>Анги нэмэх</span>
        </button>
        <button id="back" aria-label="Сайт руу буцах" title="Сайт руу буцах (Esc)">
          <svg viewBox="0 0 24 24"><path d="M10 4H4v16h6M9 12h12m-5-5 5 5-5 5"/></svg>
        </button>
        <button id="to-home">Миний сан</button>
        <button id="close" aria-label="Цэс хаах" title="Цэс хаах (M)"><svg viewBox="0 0 24 24"><path d="m6 6 12 12M18 6 6 18"/></svg></button>
      </header>
      <div id="mobile-nav"></div>
      <nav id="rail" aria-label="Үндсэн цэс">
        <div id="filters"><small id="rail-label"></small></div>
        <div id="rail-foot">
          <button id="keys" title="Товчлолууд" aria-label="Товчлолууд" aria-expanded="false" aria-controls="key-help">
            <svg viewBox="0 0 24 24" aria-hidden="true"><rect x="2" y="5" width="20" height="14" rx="3"/><path d="M6 9h.1M10 9h.1M14 9h.1M18 9h.1M6 12h.1M10 12h.1M14 12h.1M18 12h.1M9 15h6"/></svg><span>Товчлолууд</span>
          </button>
        </div>
      </nav>
      <section id="key-help" aria-label="Товчлолууд" hidden>
        <div class="line"><h2>Товчлолууд</h2><button id="keys-close" aria-label="Хаах">✕</button></div>
        <p>Хайх <kbd>Ctrl + K</kbd></p><p>Тоглуулах, зогсоох <kbd>Space</kbd></p>
        <p>10 секунд ухраах, урагшлуулах <kbd>← →</kbd></p><p>Өмнөх, дараах анги <kbd>P / N</kbd></p>
        <p>Эхлэл, төгсгөл алгасах <kbd>S</kbd></p><p>Ангийн жагсаалт <kbd>M</kbd></p>
        <p>Буцах <kbd>Esc</kbd></p>
      </section>
      <div id="body">
        <section id="pm" hidden aria-label="Playmax анимэ">
          <div class="pm-head">
            <h1>Playmax</h1>
            <div class="pm-actions"><label><input type="checkbox" id="pm-capture"> Авто JSON<span id="pm-found" title="Энэ табад илэрсэн анги"></span></label>
            <button id="pm-sync" class="primary">Бүгдийг синк хийх</button></div>
          </div>
          <div class="pm-tools">
            <div id="pm-tabs" class="tabs" role="group" aria-label="Ангилал">
              <button data-group="all" aria-pressed="true">Бүх анимэ</button>
              <button data-group="latest" aria-pressed="false">Шинээр нэмэгдсэн</button>
              <button data-group="seen" aria-pressed="false">Үзсэн</button>
              <button data-group="like" aria-pressed="false">Дуртай</button>
              <button data-group="save" aria-pressed="false">Хадгалсан</button>
            </div>
            <label class="search">
              <svg aria-hidden="true" viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
              <input id="pm-search" type="search" placeholder="Анимэ хайх…" aria-label="Playmax анимэ хайх">
              <kbd>/</kbd>
            </label>
          </div>
          <div class="genres" id="pm-genres" role="group" aria-label="Playmax төрлөөр шүүх"></div>
          <div id="pm-stats"><span id="pm-count"></span><output id="pm-info" role="status"></output></div>
          <p id="pm-hint"></p>
          <section id="pm-detail" hidden aria-labelledby="pm-name">
            <div class="pm-actions"><h2 id="pm-name"></h2><button id="pm-close" aria-label="Хаах">✕</button></div>
            <output id="pm-message" role="status"></output>
            <div id="pm-episodes"></div>
            <div class="pm-actions">
              <button id="pm-deep" class="primary" hidden>Каталогоос хайх</button>
              <button id="pm-site" hidden>Playmax дээр нээх</button>
            </div>
          </section>
          <div id="pm-grid"></div>
          <button id="pm-more" hidden>Цааш үзэх</button>
        </section>
        <section id="hero">
          <img id="art" alt="" width="1720" height="614">
          <div class="caption">
            <h1></h1><p></p>
            <div id="hero-progress" hidden><i></i></div>
            <div id="hero-actions" class="line">
              <button id="watch" class="primary"><svg viewBox="0 0 24 24"><path d="M6 4v16l14-8Z" fill="currentColor"/></svg><span></span></button>
              <button id="episodes"><svg viewBox="0 0 24 24"><path d="M4 6h1m4 0h11M4 12h1m4 0h11M4 18h1m4 0h11"/></svg>Ангиуд</button>
            </div>
          </div>
        </section>
        <section id="import-panel" aria-labelledby="edit-title" hidden>
          <h2 id="edit-title">Анги нэмэх</h2>
          <div class="inputs">
        <label id="file-label"><input type="file" id="file" accept=".json,.txt,application/json,text/plain">
          <svg viewBox="0 0 24 24"><path d="M12 16V3m-5 5 5-5 5 5M4 16v4h16v-4"/></svg>
          <strong>Файл сонгох эсвэл чирж оруулах</strong>
          <small>JSON, TXT · 16 МБ хүртэл</small>
        </label>
            <div class="editor">
        <div class="editor-head"><label for="paste">JSON оруулах</label>
          <button id="sample" type="button" aria-expanded="false" aria-controls="example">Жишээ</button>
        </div>
        <pre id="example" hidden>{
  "path": "sky-01",
  "atitle": "Шөнийн тэнгэр",
  "number": 1,
  "download_link": "https://example.com/1.mp4"
}</pre>
        <textarea id="paste" spellcheck="false" autocapitalize="off" placeholder="JSON эсвэл DevTools лог…"></textarea>
        <button id="add" class="primary"><svg viewBox="0 0 24 24"><path d="M5 12h14M12 5v14"/></svg>Нэмэх / шинэчлэх</button>
            </div>
          </div>
          <div class="line manage">
          <button id="export" title="Export JSON"><svg viewBox="0 0 24 24"><path d="M12 3v12m-5-5 5 5 5-5M4 16v4h16v-4"/></svg>Нөөцлөх</button>
          <button id="clear" title="Clear Library"><svg viewBox="0 0 24 24"><path d="M3 6h18M9 6V3h6v3M6 6l1 15h10l1-15M10 10v7m4-7v7"/></svg>Сан цэвэрлэх</button>
          </div>
        </section>
        <output id="status" role="status"></output>
        <section id="shelf">
          <div class="tools">
            <div class="tabs" role="group" aria-label="Сангийн шүүлтүүр">
              <button id="all" aria-pressed="true">Бүгд</button>
              <button id="recent" aria-pressed="false">Үргэлжлүүлэх</button>
              <button id="favorites" aria-pressed="false"><svg viewBox="0 0 24 24"><path d="m12 3 2.9 5.9 6.5.9-4.7 4.6 1.1 6.5-5.8-3.1-5.8 3.1 1.1-6.5-4.7-4.6 6.5-.9Z"/></svg>Дуртай</button>
            </div>
        <div class="search">
          <svg viewBox="0 0 24 24"><circle cx="10" cy="10" r="7"/><path d="m15 15 6 6"/></svg>
          <input type="search" id="query" placeholder="Нэр эсвэл #12 гэж хайх…" aria-label="Анимэ эсвэл анги хайх" autocomplete="off" spellcheck="false">
          <button id="reset" class="icon" title="Хайлт цэвэрлэх" aria-label="Хайлт цэвэрлэх" hidden>✕</button>
          <kbd id="shortcut">/</kbd>
        </div>
          </div>
          <div class="genres" id="local-genres" role="group" aria-label="Санг төрлөөр шүүх"></div>
          <div id="summary"><span id="count" aria-live="polite"></span><span id="source" role="status"></span></div>
          <div id="library">
            <section id="scroll">
              <div id="empty"></div>
              <div id="groups"></div>
              <button id="more" hidden>Цааш үзэх</button>
            </section>
            <section id="tray" hidden></section>
          </div>
        <article hidden>
          <div id="anime"></div>
          <h2 id="title"></h2>
          <div id="desc"></div>
          <div id="actions" class="line">
            <button id="restart">↺ Эхнээс нь</button>
            <button id="remove" title="Сонгосон ангийг устгах">Анги устгах</button>
          </div>
        </article>
        </section>
      </div>
      <div id="dock" hidden>
        <button id="now" title="Сонгосон анги руу очих">
          <span></span><small id="clock"></small>
        </button>
        <div id="timeline">
          <div class="meter"><i id="elapsed"></i></div>
          <input id="seek" disabled type="range" min="0" step="0.1" value="0" aria-label="Тоглуулах хугацаа">
          <span id="seek-label" hidden></span>
        </div>
        <div class="transport">
          <button id="prev" title="Өмнөх анги (P)" aria-label="Өмнөх анги"><svg viewBox="0 0 24 24"><path d="M5 5v14M19 5 8 12l11 7Z"/></svg></button>
          <button id="toggle" title="Тоглуулах / түр зогсоох (Space)" aria-label="Тоглуулах"><svg viewBox="0 0 24 24"><path id="play-icon" d="M6 4v16l14-8Z"/></svg></button>
          <button id="next" title="Дараах анги (N)" aria-label="Дараах анги"><svg viewBox="0 0 24 24"><path d="M19 5v14M5 5l11 7-11 7Z"/></svg></button>
          <select id="speed" title="Тоглох хурд" aria-label="Тоглох хурд">
            <option value="0.5">0.5×</option><option value="0.75">0.75×</option>
            <option value="1" selected>1×</option><option value="1.25">1.25×</option>
            <option value="1.5">1.5×</option><option value="1.75">1.75×</option><option value="2">2×</option>
          </select>
          <button id="autonext" aria-pressed="false" aria-label="Дараагийн ангийг автоматаар тоглуулах" title="Дараагийн ангийг автоматаар тоглуулах">
            <svg viewBox="0 0 24 24"><path d="M4 9a8 8 0 0 1 15-1l1 2m0-5v5h-5M20 15a8 8 0 0 1-15 1l-1-2m0 5v-5h5"/></svg>Авто
          </button>
        </div>
      </div>
      <section id="mini" hidden aria-label="Сонгосон анги">
        <button id="mini-title" title="Тоглуулах"><span id="mini-art"></span><span><strong></strong><small></small></span></button>
        <div id="mini-main">
          <div class="line">
            <button id="mini-prev" aria-label="Өмнөх анги"></button>
            <button id="mini-play" aria-label="Тоглуулах"></button>
            <button id="mini-next" aria-label="Дараагийн анги"></button>
          </div>
          <div id="mini-progress"><span id="mini-time"></span><div id="mini-line"><i></i></div><span id="mini-end"></span></div>
        </div>
        <div class="line" id="mini-options">
          <button id="mini-star" aria-label="Дуртай" title="Дуртай"></button>
          <button id="mini-mute" aria-label="Дуу хаах" title="Дуу хаах"></button>
          <input type="range" id="volume" min="0" max="100" aria-label="Дууны түвшин">
          <button id="mini-list" aria-label="Ангиуд" title="Ангиуд"></button>
        </div>
      </section>
    </aside>
    </dialog>`;
  const $ = selector => root.querySelector(selector);
  const player = $('dialog');
  const video = $('video');
  const sidebar = $('aside');
  const paste = $('#paste');
  const description = $('#desc');
  const details = $('article');
  const skip = $('#skip');
  let library = Object.create(null);
  let active = null;
  let hlsPlayer = null;
  let playbackId = 0;
  let pausedSiteVideo = null;
  let skippedTo = null;

  for (const svg of root.querySelectorAll('svg')) svg.setAttribute('aria-hidden','true');
  const query = $('#query');
  const reduceMotion = matchMedia('(prefers-reduced-motion: reduce)');
  function animate(el, frames, duration = 220) {
    if (!reduceMotion.matches && el.animate) el.animate(frames, { duration, easing: 'cubic-bezier(.2,.75,.22,1)' });
  }
  function applyTheme(value) {
    const picker = $('#theme');
    picker.value = value || 'cinema';
    if (!picker.value) picker.value = 'cinema';
    host.dataset.theme = player.dataset.theme = picker.value;
    animate($('#art'), [{ opacity: .42, transform: 'scale(1.025)' }, { opacity: 1, transform: 'none' }], 480);
  }
  $('#theme').onchange = event => {
    applyTheme(event.target.value);
    try { localStorage.setItem(THEME, event.target.value); }
    catch { status('Загварыг хадгалж чадсангүй.', true); }
    event.target.blur();
  };
  applyTheme(setting(THEME));

  const wideScreen = matchMedia('(min-width:840px)');
  const onHome = () => player.classList.contains('home');
  const splitView = () => onHome() && wideScreen.matches && !onlyRecent && matches.length > 0;
  let featured = null;
  function toggleImport(show) {
    sidebar.classList.toggle('editing', show);
    $('#import-panel').hidden = !show;
    $('#import-toggle span').textContent = show ? 'Сан руу буцах' : 'Анги нэмэх';
    $('#import-toggle').setAttribute('aria-expanded',String(show));
    $('#import-toggle').setAttribute('aria-label',$('#import-toggle span').textContent);
    $('#edit-title').textContent = catalog.length ? 'Анги нэмэх, шинэчлэх' : 'Эхний ангиа нэмэх';
    $('#body').scrollTop = 0;
    $('#status').textContent = '';
  }
  $('#import-toggle').onclick = () => {
    toggleImport($('#import-panel').hidden);
    if (!$('#import-panel').hidden) paste.focus({preventScroll:true});
  };

  function fillHero(key) {
    if (!$('#art').hasAttribute('src')) $('#art').src = artwork();
    featured = key;
    const ep = key === null ? null : library[key];
    const info = historyByKey.get(key);
    refreshMini(key,ep,info);
    sidebar.classList.toggle('has-data',!!ep);
    sidebar.classList.toggle('fresh',!ep);
    $('#hero h1').textContent = ep ? ep.anime : 'Миний анимэ сан';
    $('#hero h1').title = ep?.anime || '';
    $('#hero p').textContent = ep ? ep.title + (info?.time ? '  ·  ' + clock(info.time) : '') :
      'Дуртай цувралаа нэмээд, үзсэн хэсгээсээ үргэлжлүүлээрэй.';
    $('#hero-progress').hidden = !info?.time || !info?.duration;
    $('#hero-progress i').style.width = percent(info) + '%';
    $('#hero-actions').hidden = !ep;
    $('#watch span').textContent = info?.time ? 'Үргэлжлүүлэх' : info?.done ? 'Дахин үзэх' : 'Тоглуулах';
  }
  $('#watch').onclick = () => { if (featured !== null) select(featured); };
  $('#episodes').onclick = () => {
    localGenres.reset();
    onlyRecent = onlyStars = false;
    query.value = '';
    filterCatalog(true,true);
    const picked = $('.grid [aria-current]') || $('.grid button');
    picked?.focus({preventScroll:true});
    picked?.scrollIntoView({block:'center',behavior:reduceMotion.matches ? 'instant' : 'smooth'});
  };
  function home() {
    savePosition();
    stopPlayback();
    player.classList.remove('viewing','idle');
    player.classList.add('home');
    arrange();
    video.hidden = true;
    active = null;
    query.value = '';
    onlyStars = onlyRecent = false;
    setSidebar(true);
    toggleImport(false);
    refresh();
    $('#body').scrollTop = 0;
    player.focus({preventScroll:true});
  }
  $('#to-home').onclick = $('#brand').onclick = ()=>{ home(); pm?.show(false); };
  $('#browse').onclick = home;
  wideScreen.onchange = () => { if (player.open) drawGroups(); };
  function startViewing() {
    player.classList.remove('home');
    player.classList.add('viewing');
    arrange();
    toggleImport(false);
    setSidebar(false);
    filterCatalog(true,true);
    video.focus({preventScroll:true});
  }

  sidebar.addEventListener('focusin', () => sidebar.classList.remove('hover'));
  sidebar.addEventListener('pointerdown', () => sidebar.classList.remove('hover'));

  $('#sample').onclick = () => {
    const sample = $('#example');
    sample.hidden = !sample.hidden;
    $('#sample').setAttribute('aria-expanded',String(!sample.hidden));
    $('#sample').textContent = sample.hidden ? 'Жишээ' : 'Нуух';
  };
  let statusTimer;
  function status(text, error = false) {
    clearTimeout(statusTimer);
    if (!error && !sidebar.classList.contains('editing')) {
      statusTimer = setTimeout(() => { $('#status').textContent = ''; }, 3500);
    }
    $('#status').textContent = text;
    $('#status').classList.toggle('error', error);
    if (sidebar.classList.contains('editing')) $('#status').scrollIntoView({block:'nearest'});
  }

  function notice(text = '') {
    $('#notice').textContent = text;
    $('#notice').hidden = !text;
  }

  function setSidebar(open, hover = false) {
    if (!open && onHome()) return;
    if (!open && sidebar.contains(root.activeElement)) root.activeElement.blur();
    sidebar.inert = !open;
    if (open && !isOpen() && onlyRecent) drawRecent();
    player.classList.toggle('shown', open);
    sidebar.classList.toggle('hover', open && hover);
  }
  const isOpen = () => player.classList.contains('shown');
  sidebar.onpointerleave = () => {
    if (sidebar.classList.contains('hover') && root.activeElement !== paste) setSidebar(false);
  };
  $('#open').onclick = () => setSidebar(true);
  $('#close').onclick = () => setSidebar(false);
  paste.onfocus = () => sidebar.classList.remove('hover');
  video.onpointerdown = () => {
    if (matchMedia('(max-width:739px)').matches) setSidebar(false);
  };

  // Preserve 3.x timestamps. New metadata is separate from exported episode data.
  const PROGRESS = 'easymax_watch:';
  const SPEED = 'easymax_speed';
  const AUTO = 'easymax_autoNext';
  const historyByKey = new Map();
  let autoNext = setting(AUTO) === 'on';
  let rate = Number(setting(SPEED));
  let countdown = null;
  let priorKey = null, followingKey = null;
  let canAdvance = false;

  const rates = Array.from($('#speed').options, opt => Number(opt.value));
  if (!rates.includes(rate)) rate = 1;
  $('#speed').value = String(rate);
  $('#autonext').setAttribute('aria-pressed', String(autoNext));

  function clock(seconds) {
    if (!Number.isFinite(seconds) || seconds < 0) return '–:–';
    const n = Math.floor(seconds);
    const pair = x => String(x).padStart(2, '0');
    return (n >= 3600 ? Math.floor(n/3600) + ':' + pair(Math.floor(n/60)%60) :
      Math.floor(n/60)) + ':' + pair(n%60);
  }

  function readHistory() {
    historyByKey.clear();
    try {
      for (const storageKey of Object.keys(localStorage)) {
        if (!storageKey.startsWith(POSITION)) continue;
        const key = storageKey.slice(POSITION.length);
        if (!library[key]) continue;
        reloadProgress(key);
      }
    } catch { status('Үзсэн явцыг уншиж чадсангүй.', true); }
  }

  function reloadProgress(key) {
    let info;
    try { info = JSON.parse(setting(PROGRESS + key)); } catch { /* Legacy timestamps still work. */ }
    const time = Number(setting(POSITION + key)) || 0;
    if (time > 0 || info?.done) {
      historyByKey.set(key, { time, duration: Number(info?.duration) || 0,
        updated: Number(info?.updated) || 0, done: info?.done === true });
    } else historyByKey.delete(key);
  }

  function percent(info) {
    if (info?.done) return 100;
    return info?.duration ? Math.min(100, Math.max(0, info.time/info.duration*100)) : 0;
  }

  function decorateEpisode(item) {
    const info = historyByKey.get(item.dataset.key);
    item.toggleAttribute('data-done', !!info?.done);
    item.toggleAttribute('data-seen', !info?.done && !!info?.time);
    item.style.setProperty('--seen', percent(info) + '%');
    const ep = library[item.dataset.key];
    if (ep) item.title = ep.title + (info?.done ? ' · Үзсэн' : info?.time ? ' · ' + clock(info.time) : '');
  }

  const scrub = $('#seek');
  const seekLabel = $('#seek-label');
  function syncTimeline() {
    const duration = video.duration;
    scrub.disabled = !readyToSave || !Number.isFinite(duration) || duration <= 0;
    if (!scrub.disabled) {
      scrub.max = String(duration);
      scrub.value = String(video.currentTime);
      scrub.setAttribute('aria-valuetext', clock(video.currentTime) + ' / ' + clock(duration));
    }
  }
  scrub.onpointerup = () => scrub.blur();
  scrub.oninput = () => {
    seek(Number(scrub.value));
    updateClock();
  };
  scrub.onpointermove = event => {
    if (scrub.disabled) return;
    const box = scrub.getBoundingClientRect();
    const x = Math.max(0, Math.min(event.clientX - box.left, box.width));
    seekLabel.style.left = Math.min(box.width-27, Math.max(27,x)) + 'px';
    seekLabel.textContent = clock(video.duration * x / box.width);
    seekLabel.hidden = false;
  };
  scrub.onpointerleave = scrub.onblur = () => { seekLabel.hidden = true; };
  video.addEventListener('durationchange', syncTimeline);

  function updateClock() {
    syncTimeline();
    const time = video.currentTime;
    const duration = video.duration;
    $('#clock').textContent = clock(time) + ' / ' + clock(duration);
    $('#elapsed').style.transform = 'scaleX(' + (duration > 0 ? Math.min(time / duration, 1) : 0) + ')';
  }

  function cover(name,local = true) {
    const tile = document.createElement('div');
    tile.className = 'cover';
    tile.setAttribute('aria-hidden','true');
    let hash = 0;
    for (const letter of name) hash = (hash * 31 + letter.codePointAt(0)) >>> 0;
    if (local) pm?.art(name,tile);
    // Compact original landscape prints for entries without Playmax artwork.
    const colors = [
      ['#15295b','#819cf1','#ffb483','#242950','#111733'],
      ['#171942','#5a6cc1','#e6b7f5','#454094','#202056'],
      ['#0d394c','#338c9d','#f6d7a4','#1b5c69','#102f40'],
      ['#4f2c56','#ce586b','#ffd194','#922e53','#40243f'],
      ['#153348','#5ba286','#eddfa7','#266758','#113a39'],
      ['#262038','#846ba5','#fda288','#593b64','#2a2448']
    ][hash%6];
    const x = 24 + ((hash>>>3)%54), y = 39 + (hash>>>9)%17;
    let seed = hash;
    const random = () => (seed = (Math.imul(seed,1664525) + 1013904223) >>> 0) / 4294967296;
    let ink = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 140"><defs><linearGradient id="g" x2="0" y2="1"><stop stop-color="'+colors[0]+'"/><stop offset=".44" stop-color="'+colors[1]+'"/><stop offset=".69" stop-color="'+colors[2]+'"/></linearGradient></defs><path fill="url(#g)" d="M0 0h100v140H0z"/>';
    for (let n=0;n<28;n++) ink += '<circle cx="'+Math.floor(random()*100)+'" cy="'+Math.floor(random()*53)+'" r=".38" fill="white" opacity=".65"/>';
    ink += '<circle cx="'+x+'" cy="'+y+'" r="'+(11+hash%12)+'" fill="#fff0c8"/>';
    for (let j=0;j<3;j++) {
      let line = 'M0 140';
      for (let i=0;i<=100;i+=5) {
        const h = Math.round(70+j*16 + 11*Math.sin(i*.064+x+j*2) - random()*10);
        line += ' L'+i+' '+h;
      }
      ink += '<path d="'+line+' L100 140Z" fill="'+colors[j===0?3:4]+'" opacity="'+[.64,.78,1][j]+'"/>';
    }
    for (let n=0;n<8;n++) {
      const cx = Math.floor(random()*100), cy = Math.floor(99+random()*25);
      ink+='<path fill="'+colors[4]+'" d="M'+cx+' '+(cy-24)+'l-4 14h2l-5 10h5v16h4v-16h5l-5-10h2z"/>';
    }
    tile.style.setProperty('--tile','url("data:image/svg+xml,'+encodeURIComponent(ink+'</svg>')+'")');
    return tile;
  }

  function clearTray() {
    $('#tray').replaceChildren();
    $('#tray').hidden = true;
    $('#library').classList.remove('split');
  }
  function drawRecent() {
    clearTray();
    const focusedKey = root.activeElement?.matches('.recent') ? root.activeElement.dataset.key : null;
    const words = fold(query.value.replace(/#\d+(?:\.\d+)?/, '')).split(' ').filter(Boolean);
    const number = query.value.match(/#(\d+(?:\.\d+)?)/)?.[1];
    const rows = [...historyByKey].filter(([key, info]) => {
      const ep = library[key];
      if (!ep || info.done || info.time <= 0 || !localGenres.accepts(seriesGenres.get(ep.anime))) return false;
      if (number && numberKey(ep.number) !== numberKey(number)) return false;
      const name = fold(ep.anime + ' ' + ep.title);
      return words.every(word => name.includes(word));
    }).sort((a,b) => b[1].updated - a[1].updated);
    $('#count').textContent = rows.length + ' дуусаагүй анги';
    $('#empty').hidden = rows.length > 0;
    $('#empty').textContent = query.value || localGenres.value ? 'Илэрц олдсонгүй.' : 'Үзэж эхэлсэн ангиуд энд харагдана.';
    $('#more').hidden = rows.length <= limit;
    const fragment = document.createDocumentFragment();
    for (const [key, info] of rows.slice(0, limit)) {
      const ep = library[key];
      const entry = button('', () => {
        if (key !== active || !video.src) select(key);
        else play();
        setSidebar(false);
      }, 'recent');
      entry.dataset.key = key;
      entry.innerHTML = '<strong></strong><span></span><small></small><div class="meter"><i></i></div>';
      entry.prepend(cover(ep.anime));
      entry.querySelector('strong').textContent = ep.anime;
      entry.querySelector('span').textContent = ep.title;
      entry.querySelector('small').textContent = clock(info.time);
      entry.querySelector('i').style.width = percent(info) + '%';
      if (key === active) entry.setAttribute('aria-current','true');
      fragment.append(entry);
    }
    $('#groups').replaceChildren(fragment);
    if (focusedKey) {
      const entry = [...root.querySelectorAll('.recent')].find(item => item.dataset.key === focusedKey);
      entry?.focus({preventScroll:true});
    }
    placeDetails();
  }

  function updateNeighbors() {
    const ep = library[active];
    const rows = ep ? catalog.find(g => g.name === ep.anime)?.rows : null;
    const index = rows?.findIndex(row => row.key === active) ?? -1;
    priorKey = rows?.[index-1]?.key ?? null;
    followingKey = rows?.[index+1]?.key ?? null;
    const next = library[followingKey];
    // Never silently jump a missing episode, switch series or guess a special's order.
    canAdvance = !!ep && !!next && /^\d+$/.test(clean(ep.number)) &&
      /^\d+$/.test(clean(next.number)) && Number(next.number) === Number(ep.number)+1 &&
      Number(rows[index-1]?.ep.number) !== Number(ep.number) &&
      Number(rows[index+2]?.ep.number) !== Number(next.number);
    $('#prev').disabled = priorKey === null;
    $('#next').disabled = followingKey === null;
    $('#prev').title = priorKey !== null ? 'P · ' + library[priorKey].title : 'Өмнөх анги байхгүй';
    $('#next').title = followingKey !== null ? 'N · ' + next.title : 'Дараах анги байхгүй';
  }

  function goTo(key) {
    if (key === null || !library[key]) return;
    select(key);
    $('#now').click();
    if (matchMedia('(max-width:739px)').matches) setSidebar(false);
  }

  function cancelUpcoming() {
    clearInterval(countdown);
    countdown = null;
    $('#upcoming').hidden = true;
  }

  function showUpcoming() {
    cancelUpcoming();
    if (followingKey === null || !video.ended || !player.open) return;
    const next = library[followingKey];
    $('#upcoming').hidden = false;
    $('#end-title').textContent = next.anime + ' · ' + next.title;
    if (matchMedia('(max-width:739px)').matches) setSidebar(false);
    const label = $('#end-label');
    label.textContent = canAdvance ? 'Дараагийн анги' : 'Санд байгаа дараах анги';
    if (!autoNext || !canAdvance) return;
    let seconds = 5;
    const tick = () => {
      if (!player.open || !video.ended || !autoNext) return cancelUpcoming();
      if (seconds <= 0) return goTo(followingKey);
      label.textContent = seconds-- + ' секундын дараа тоглоно';
    };
    countdown = setInterval(tick, 1000);
    tick();
  }

  function remember(key, value) {
    try { localStorage.setItem(key, value); }
    catch { status('Тохиргоог хадгалж чадсангүй.', true); }
  }
  $('#speed').onchange = event => {
    rate = Number(event.target.value);
    video.defaultPlaybackRate = video.playbackRate = rate;
    remember(SPEED, String(rate));
    event.target.blur();
  };
  $('#autonext').onclick = () => {
    autoNext = !autoNext;
    remember(AUTO, autoNext ? 'on' : 'off');
    $('#autonext').setAttribute('aria-pressed', String(autoNext));
    status(autoNext ? 'Залгаа ангийг автоматаар тоглуулна.' : 'Автомат шилжилт унтарлаа.');
    if (video.ended) showUpcoming();
  };
  $('#prev').onclick = () => goTo(priorKey);
  $('#next').onclick = $('#play-next').onclick = () => goTo(followingKey);
  $('#cancel-next').onclick = cancelUpcoming;
  $('#restart').onclick = () => {
    if (!readyToSave) return;
    seek(0);
    savePosition();
    play();
  };
  $('#toggle').onclick = () => video.paused ? play() : video.pause();
  function showPlayState() {
    $('#toggle').setAttribute('aria-label', video.paused ? 'Тоглуулах' : 'Түр зогсоох');
    $('#play-icon').setAttribute('d', video.paused ? 'M6 4v16l14-8Z' : 'M5 4h4v16H5zM15 4h4v16h-4z');
  }
  video.addEventListener('play', () => { cancelUpcoming(); showPlayState(); });
  video.addEventListener('pause', showPlayState);
  video.addEventListener('seeking', cancelUpcoming);
  video.addEventListener('ended', showUpcoming);

  // Store each episode separately so a timer in another tab cannot overwrite
  // the whole progress map. Flush before changing sources, keys or modes.
  let savedAt = 0;
  let readyToSave = false;
  let resumeAt = 0;
  let startupTimer;

  function savePosition() {
    if (!readyToSave || active === null || !player.open || video.readyState < 1) return;
    const t = video.currentTime;
    if (!Number.isFinite(t)) return;
    try {
      const done = video.ended;
      const time = done ? 0 : t;
      const previous = historyByKey.get(active);
      if (!done && !time && (previous?.done || (!previous && !savedAt))) return;
      savedAt = Date.now();
      const info = { duration: Number.isFinite(video.duration) ? video.duration : 0, updated: savedAt, done };
      localStorage.setItem(POSITION + active, String(time));
      localStorage.setItem(PROGRESS + active, JSON.stringify(info));
      if (time > 0 || done) historyByKey.set(active, { ...info, time });
      else historyByKey.delete(active);
      if (done !== !!previous?.done) updateSeriesLabel(library[active]?.anime);
      if (onlyRecent && isOpen()) drawRecent();
      else {
        const item = $('.grid [aria-current]');
        if (item) decorateEpisode(item);
      }
    } catch { status('Үзсэн хугацааг хадгалж чадсангүй.', true); }
  }

  video.addEventListener('loadedmetadata', () => {
    clearTimeout(startupTimer);
    if (!player.open || active === null || !video.src) return;
    if (resumeAt > 0 && resumeAt < video.duration) seek(resumeAt);
    readyToSave = true;
    video.playbackRate = rate;
    $('#restart').disabled = false;
    updateClock();
  });
  video.addEventListener('timeupdate', () => {
    if (!readyToSave) return;
    updateClock();
    if (Date.now() - savedAt >= 5000) savePosition();
  });
  for (const event of ['pause', 'ended']) video.addEventListener(event, savePosition);
  video.addEventListener('seeked', () => { if (video.paused) savePosition(); });
  window.addEventListener('pagehide', savePosition);
  document.addEventListener('visibilitychange', () => { if (document.hidden) savePosition(); });

  function stopPlayback() {
    cancelUpcoming();
    $('#restart').disabled = true;
    scrub.disabled = true;
    scrub.value = '0';
    seekLabel.hidden = true;
    $('#elapsed').style.transform = 'scaleX(0)';
    $('#clock').textContent = '';
    savedAt = 0;
    clearTimeout(startupTimer);
    readyToSave = false;
    $('#source').textContent = '';
    playbackId++;
    skippedTo = null;
    video.onerror = null;
    $('#retry').hidden = true;
    $('#site-video').hidden = true;
    hlsPlayer?.destroy();
    hlsPlayer = null;
    video.pause();
    video.removeAttribute('src');
    video.load();
    showPlayState();
    skip.hidden = true;
    notice();
  }

  function play() {
    const id = playbackId;
    video.play().catch(error => {
      if (id === playbackId && error.name === 'NotAllowedError') {
        notice('Тоглуулахын тулд Space эсвэл ▶ дарна уу.');
      }
    });
  }

  // Some APIs put MP4 links in vidN or a playlist in download_link.
  // Prefer the actual file extension, and use the field as a hint for opaque URLs.
  function sourcesFor(ep) {
    if (!ep) return [];
    const sources = [];
    const seen = new Set();
    for (const value of [ep.url, ep.hls, ...(ep.alternates || [])]) {
      if (!value || seen.has(value)) continue;
      seen.add(value);
      const path = new URL(value).pathname;
      const hls = /\.m3u8?$/i.test(path) ||
        (value !== ep.url && !/\.(?:mp4|m4v|webm|mov|ogv)$/i.test(path));
      sources.push({ url: value, hls });
    }
    return sources;
  }

  function loadEpisode(episode, startPlaying) {
    const queue = sourcesFor(episode);
    let position = Number(setting(POSITION + active)) || 0;
    let attempt = 0;
    const failures = [];

    async function nextSource() {
      stopPlayback();
      const id = playbackId;
      const source = queue[attempt++];
      if (!source) {
        if (pm?.recover(active)) return;
        $('#source').textContent = 'Алдаа';
        notice(failures.join(' · ') + ' — Browse Mode руу буцаж ангийг дахин нээнэ үү.');
        $('#retry').hidden = false;
        $('#site-video').hidden = !pausedSiteVideo?.isConnected;
        return;
      }

      video.autoplay = startPlaying;
      resumeAt = position;
      const label = source.hls ? 'HLS' : 'MP4';
      const fail = reason => {
        if (id !== playbackId) return;
        if (readyToSave && video.currentTime > 0) {
          startPlaying = !video.paused;
          position = video.currentTime;
          savePosition();
        }
        failures.push(label + ' ' + attempt + ' (' + reason + ')');
        void nextSource();
      };
      video.onerror = () => {
        const reasons = ['', 'тасалдсан', 'сүлжээ', 'кодек', 'холбоос эсвэл формат'];
        fail(reasons[video.error?.code] || 'алдаа');
      };
      $('#source').textContent = label;
      if (attempt > 1) notice('Эх үүсвэр шалгаж байна · ' + attempt + '/' + queue.length);
      const start = () => {
        if (id !== playbackId) return;
        if (startPlaying) play();
        else notice('Энэ ангийг үзэж дууссан. Дахин үзэх бол Space дарна уу.');
      };
      startupTimer = setTimeout(() => {
        if (!readyToSave) fail('хугацаа хэтэрсэн');
      }, 20000);
      try {
        if (!source.hls || video.canPlayType('application/vnd.apple.mpegurl')) {
          video.src = source.url;
          start();
          return;
        }
        notice('HLS ачаалж байна…');
        const Hls = typeof window.Hls?.isSupported === 'function'
          ? window.Hls : (await import(HLS_MODULE)).default;
        if (id !== playbackId) return;
        if (!Hls.isSupported()) return fail('HLS дэмжихгүй');
        $('#source').textContent = 'HLS · hls.js';
        hlsPlayer = new Hls();
        hlsPlayer.on(Hls.Events.ERROR, (_, data) => {
          if (!data.fatal) return;
          const code = Number(data.response?.code);
          fail(code >= 400 && code < 600 ? 'HTTP ' + code :
            data.type === 'networkError' ? 'сүлжээ эсвэл CORS' : 'HLS формат');
        });
        hlsPlayer.on(Hls.Events.MANIFEST_PARSED, start);
        hlsPlayer.loadSource(source.url);
        hlsPlayer.attachMedia(video);
      } catch { fail(source.hls ? 'HLS ачаалсангүй' : 'ачаалсангүй'); }
    }
    void nextSource();
  }

  const collator = new Intl.Collator('mn', { numeric: true, sensitivity: 'base' });
  const PAGE = 30;
  const BATCH = 60;
  const fold = text => String(text).normalize('NFKC').toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  const numberKey = value => String(value).trim().replace(/^0+(?=\d)/, '');
  let catalog = [];
  let matches = [];
  let expanded = null;
  let offset = 0;
  let limit = BATCH;
  let onlyStars = false;
  let onlyRecent = false;
  let favorites = readStars();

  function readStars() {
    try {
      const list = JSON.parse(setting(STARS));
      if (Array.isArray(list)) return new Set(list.filter(name => typeof name === 'string'));
    } catch { /* Keep the episode registry usable even if preferences are invalid. */ }
    return new Set();
  }

  function button(label, action, className = '') {
    const el = document.createElement('button');
    el.className = className;
    el.textContent = label;
    el.onclick = action;
    return el;
  }

  // One set of controls for both collections. Counts are for distinct series.
  function genrePicker(element, online, changed) {
    let current = '', expanded = false, last = '', latestRows;
    const list = document.createElement('div');
    list.className = 'genre-list';
    const order = document.createElement('select');
    order.setAttribute('aria-label','Эрэмбэ');
    for (const [key,name] of [['','Нэрээр'],['new','Шинээр нэмэгдсэн'],['count','Олон ангитай эхэнд'],['az','Я → А']]) {
      if (!online || key !== 'new') order.add(new Option(name,key));
    }
    if (online) order.add(new Option('Гарсан оноор','year'));
    order.onchange = () => changed(false);
    element.append(list,order);
    function paint(rows, fixed = false) {
      order.hidden = fixed;
      latestRows = rows;
      const counts = new Map();
      if (online) for (const genre of genreRoutes.keys()) counts.set(genre,0);
      let missing = 0;
      for (const row of rows) {
        if (!row.genres?.length) missing++;
        else for (const genre of row.genres) counts.set(genre,(counts.get(genre) || 0)+1);
      }
      const names = [...counts.keys()];
      if (!online) names.sort((a,b)=>counts.get(b)-counts.get(a) || collator.compare(a,b));
      if (missing || current === '?') names.push('?');
      if (current && !names.includes(current)) current = '';
      const cut = online ? 6 : 4;
      const visible = expanded ? names : names.slice(0,cut);
      if (current && !visible.includes(current)) visible[visible.length-1] = current;
      const state = JSON.stringify([current,expanded,missing,rows.length,names.length,visible.map(k=>[k,counts.get(k)])]);
      if (last === state) return;
      last = state;
      const focused = list.contains(root.activeElement) ? root.activeElement.dataset.genre : null;
      const buttons = ['',...visible].map(key=>{
        const name = key === '?' ? 'Ангилаагүй' : key || 'Бүх төрөл';
        const n = key === '?' ? missing : key ? counts.get(key) : rows.length;
        const b = button(name,()=>{
          current = key === current ? '' : key;
          expanded = false;
          changed(true);
        });
        b.dataset.genre = key;
        b.setAttribute('aria-pressed',String(current === key));
        if (key && n) {
          const count = document.createElement('small');
          count.textContent = String(n);
          b.append(count);
        }
        return b;
      });
      if (names.length > cut) {
        const more = button(expanded ? 'Хураах' : 'Бүх ангилал',()=>{
          expanded = !expanded;
          paint(latestRows,order.hidden);
        });
        more.dataset.genre = '+';
        more.setAttribute('aria-expanded',String(expanded));
        more.insertAdjacentHTML('beforeend','<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m6 9 6 6 6-6"/></svg>');
        buttons.push(more);
      }
      list.replaceChildren(...buttons);
      if (focused !== null) (buttons.find(b=>b.dataset.genre === focused) || buttons[0]).focus({preventScroll:true});
    }
    return {
      paint, get value(){return current;}, get order(){return order.value;},
      accepts: genres=>!current || (current === '?' ? !genres?.length : genres?.includes(current)),
      reset(){current = ''; expanded = false; order.value = '';}
    };
  }
  const localGenres = genrePicker($('#local-genres'),false,()=>filterCatalog());
  const seriesGenres = new Map();

  function toggleFavorite(name) {
    favorites = readStars();
    if (favorites.has(name)) favorites.delete(name);
    else favorites.add(name);
    try { localStorage.setItem(STARS, JSON.stringify([...favorites])); }
    catch { status('Дуртай жагсаалтыг хадгалж чадсангүй.', true); }
    miniStar();
    filterCatalog(false);
  }

  let showNames = setting('easymax_layout') === 'list';
  function layoutButton() {
    const control = button('', () => {
      showNames = !showNames;
      remember('easymax_layout',showNames ? 'list' : 'grid');
      drawGroups();
      $('.layout')?.focus({ preventScroll:true });
    }, 'layout');
    control.title = showNames ? 'Дугаараар харуулах' : 'Ангийн нэрээр харуулах';
    control.setAttribute('aria-label',control.title);
    control.innerHTML = showNames
      ? '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z"/></svg>Дугаар'
      : '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M3 5h1m4 0h13M3 12h1m4 0h13M3 19h1m4 0h13"/></svg>Жагсаалт';
    return control;
  }
  function episodeGrid(group) {
    const panel = document.createElement('div');
    panel.className = 'expanded';
    if (!splitView()) panel.append(layoutButton());
    const rows = group.rows;
    offset = Math.max(0, Math.min(offset, Math.floor((rows.length-1)/PAGE) * PAGE));
    if (rows.length > PAGE) {
      const pager = document.createElement('div');
      pager.className = 'pager';
      const step = delta => { offset += delta; drawGroups(true); };
      const prev = button('←', () => step(-PAGE));
      const next = button('→', () => step(PAGE));
      prev.title = 'Өмнөх ангиуд';
      next.title = 'Дараах ангиуд';
      prev.disabled = offset === 0;
      next.disabled = offset + PAGE >= rows.length;
      const range = document.createElement('span');
      range.textContent = (offset+1) + '–' + Math.min(offset+PAGE, rows.length) + ' / ' + rows.length;
      const jump = document.createElement('input');
      jump.className = 'jump';
      jump.placeholder = '№';
      jump.inputMode = 'decimal';
      jump.title = 'Ангийн дугаар бичээд Enter дарна уу';
      jump.setAttribute('aria-label', 'Ангийн дугаараар очих');
      jump.oninput = () => jump.setCustomValidity('');
      jump.onkeydown = e => {
        if (e.key !== 'Enter' || e.isComposing) return;
        e.preventDefault();
        const value = numberKey(jump.value.replace(',', '.'));
        const index = rows.findIndex(item => item.num === value);
        if (index < 0) {
          jump.setCustomValidity('Энэ жагсаалтад ийм дугаартай анги алга.');
          jump.reportValidity();
          return;
        }
        offset = Math.floor(index / PAGE) * PAGE;
        drawGroups();
        const target = root.querySelectorAll('.grid button')[index % PAGE];
        target.focus({preventScroll:true});
        target.scrollIntoView({block:'nearest',behavior:reduceMotion.matches ? 'instant' : 'smooth'});
      };
      pager.append(prev, range, jump, next);
      panel.append(pager);
    }
    const grid = document.createElement('div');
    grid.className = showNames ? 'grid list' : 'grid';
    for (const { key, ep } of rows.slice(offset, offset + PAGE)) {
      const item = button(showNames ? ep.title : ep.number, () => {
        if (key !== active || !video.src) select(key);
        else if (video.paused) play();
        if (matchMedia('(max-width: 739px)').matches) setSidebar(false);
      });
      item.dataset.key = key;
      decorateEpisode(item);
      item.setAttribute('aria-label', group.name + ' — ' + ep.title);
      if (key === (onHome() ? featured : active)) item.setAttribute('aria-current', 'true');
      grid.append(item);
    }
    panel.append(grid);
    return panel;
  }

  const seriesLabels = new Map();
  function updateSeriesLabel(name) {
    const group = seriesLabels.get(name);
    if (!group) return;
    const {rows, meta} = group;
    const done = rows.reduce((n, row) => n + (historyByKey.get(row.key)?.done ? 1 : 0), 0);
    meta.textContent = rows.length + ' анги' + (done ? ' · ' + done + ' үзсэн' : '');
  }

  function drawGroups(reveal = false) {
    seriesLabels.clear();
    if (onlyRecent) return drawRecent();
    clearTray();
    const split = splitView();
    if (split && !matches.slice(0,limit).some(g => g.name === expanded)) {
      expanded = matches[0].name;
      offset = 0;
    }
    const container = $('#groups');
    const fragment = document.createDocumentFragment();
    let target;
    for (const group of matches.slice(0, limit)) {
      const { name, rows } = group;
      const open = expanded === name;
      const head = document.createElement('div');
      head.className = 'series';
      const toggle = button('', () => {
        expanded = open && !split ? null : name;
        if (expanded && onHome() && !query.value && !onlyStars) {
          const recent = rows.filter(r => historyByKey.get(r.key)?.time)
            .sort((a,b) => historyByKey.get(b.key).updated - historyByKey.get(a.key).updated);
          fillHero((recent[0] || rows.find(r => !historyByKey.get(r.key)?.done) || rows[0]).key);
        }
        offset = Math.floor(Math.max(0, rows.findIndex(row => row.key === (onHome() ? featured : active)))/PAGE)*PAGE;
        drawGroups(!split && !open);
        const focus = seriesLabels.get(name)?.meta.closest('button');
        focus?.focus({preventScroll:true});
      }, 'title');
      toggle.setAttribute('aria-expanded', String(open));
      toggle.innerHTML = '<span></span><svg class="chevron" viewBox="0 0 24 24"><path d="m9 5 7 7-7 7"/></svg>';
      toggle.prepend(cover(name));
      const label = toggle.querySelector('span');
      label.textContent = name;
      const meta = document.createElement('small');
      seriesLabels.set(name, {rows, meta});
      updateSeriesLabel(name);
      label.append(meta);
      const star = button('', () => toggleFavorite(name), 'star icon');
      star.innerHTML = '<svg viewBox="0 0 24 24"><path d="m12 2 3 6.3 7 1-5 5 1.2 7L12 18l-6.2 3.3L7 14.3l-5-5 7-1z"/></svg>';
      star.title = favorites.has(name) ? 'Дуртайгаас хасах' : 'Дуртайд нэмэх';
      star.setAttribute('aria-label', star.title + ' · ' + name);
      star.setAttribute('aria-pressed', String(favorites.has(name)));
      head.append(toggle, star);
      fragment.append(head);
      if (open) {
        target = head;
        if (split) {
          const heading = document.createElement('h2');
          heading.textContent = name;
          const row = document.createElement('div');
          row.className = 'series-heading';
          row.append(heading,layoutButton());
          $('#tray').append(row,episodeGrid(group));
          $('#tray').hidden = false;
          $('#library').classList.add('split');
        } else fragment.append(episodeGrid(group));
      }
    }
    container.replaceChildren(fragment);
    placeDetails();
    $('#more').hidden = matches.length <= limit;
    if (reveal && target && !onHome()) {
      target.scrollIntoView({ block: 'start', behavior: reduceMotion.matches ? 'instant' : 'smooth' });
    }
  }

  function placeDetails() {
    const grid = $('.expanded');
    details.hidden = active === null || onlyRecent || !!(query.value || onlyStars || localGenres.value) &&
      !matches.some(group => group.rows.some(row => row.key === active));
    if (grid && library[active]?.anime === expanded) grid.append(details);
    else $('#scroll').append(details);
  }

  // Cache searchable text once per import, and render just one page of episodes.
  function filterCatalog(reset = true, jump = false) {
    localGenres.paint(catalog,onlyRecent);
    sidebar.classList.toggle('history',onlyRecent);
    sidebar.classList.toggle('filtered', !!catalog.length && (!!query.value || onlyRecent || onlyStars || !!localGenres.value));
    if (reset && !jump) $('#body').scrollTop = 0;
    if (reset) $('#tray').scrollTop = 0;
    $('#recent').setAttribute('aria-pressed', String(onlyRecent));
    $('#all').setAttribute('aria-pressed', String(!onlyStars && !onlyRecent));
    $('#favorites').setAttribute('aria-pressed', String(onlyStars));
    $('#reset').hidden = !query.value;
    $('#shortcut').hidden = !!query.value;
    if (onlyRecent) {
      seriesLabels.clear();
      if (reset) { limit = BATCH; $('#scroll').scrollTop = 0; }
      matches = [];
      drawRecent();
      return;
    }
    const raw = query.value.trim();
    const token = raw.match(/#(\d+(?:\.\d+)?)/);
    const words = fold(token ? raw.replace(token[0], '') : raw).split(' ').filter(Boolean);
    const num = token ? numberKey(token[1]) : null;
    matches = [];
    let count = 0;
    for (const group of catalog) {
      if (onlyStars && !favorites.has(group.name)) continue;
      if (!localGenres.accepts(group.genres)) continue;
      const rest = words.filter(word => !group.search.includes(word));
      const rows = !rest.length && num === null ? group.rows : group.rows.filter(row =>
        (num === null || row.num === num) && rest.every(word =>
          /^\d+$/.test(word) ? row.num === numberKey(word) : row.search.includes(word)));
      if (!rows.length) continue;
      count += rows.length;
      matches.push({ name: group.name, rows, addedAt:group.addedAt, size:group.rows.length });
    }
    // Keep the latest series visible even in a library with hundreds of titles.
    if (localGenres.order === 'new') matches.sort((a,b)=>b.addedAt-a.addedAt);
    else if (localGenres.order === 'count') matches.sort((a,b)=>b.size-a.size);
    else if (localGenres.order === 'az') matches.reverse();
    else if (onHome() && !raw && !onlyStars && !localGenres.value && library[featured]) {
      const idx = matches.findIndex(g => g.name === library[featured].anime);
      if (idx > 0) matches.unshift(...matches.splice(idx,1));
    }
    $('#count').textContent = matches.length + ' анимэ · ' + count + ' анги';
    $('#empty').hidden = !!count;
    $('#empty').textContent = !catalog.length ? 'JSON эсвэл DevTools лог оруулж ангиа нэмнэ үү.' :
      localGenres.value ? 'Энэ төрөлд илэрц олдсонгүй. «Бүх төрөл» сонгоно уу.' :
      raw ? 'Илэрц олдсонгүй. Нэр эсвэл #12 гэж хайгаарай.' : 'Цувралын хажуугийн ☆ дээр дарж энд хадгална.';
    if (reset) {
      limit = BATCH;
      offset = 0;
      expanded = matches.length === 1 ? matches[0].name : null;
      if (expanded) {
        const index = matches[0].rows.findIndex(row => row.key === active);
        if (index >= 0) offset = Math.floor(index/PAGE)*PAGE;
      }
      $('#scroll').scrollTop = 0;
      const current = onHome() ? featured : active;
      if (jump && library[current]) {
        const idx = matches.findIndex(group => group.name === library[current].anime);
        if (idx >= 0) {
          limit = Math.max(BATCH, idx + 1);
          expanded = matches[idx].name;
          offset = Math.floor(matches[idx].rows.findIndex(row => row.key === current)/PAGE)*PAGE;
        }
      }
    }
    drawGroups(jump);
  }

  function focusSearch() {
    if (!catalog.length) return;
    setSidebar(true);
    toggleImport(false);
    query.focus();
    query.select();
  }
  query.oninput = () => filterCatalog();
  query.onkeydown = e => {
    if (e.isComposing) return;
    if (e.key === 'ArrowDown') {
      const first = $('#groups .recent') || $('.grid button') || $('#groups .title');
      if (first) { e.preventDefault(); first.focus(); }
    } else if (e.key === 'Escape') {
      e.preventDefault();
      query.value = '';
      filterCatalog();
      query.blur();
    } else if (e.key === 'Enter' && onlyRecent && root.querySelectorAll('.recent').length === 1) {
      e.preventDefault();
      $('.recent').click();
    } else if (e.key === 'Enter' && matches.length === 1) {
      e.preventDefault();
      if (matches[0].rows.length === 1) select(matches[0].rows[0].key);
      query.blur();
    }
  };
  $('#reset').onclick = () => { query.value = ''; filterCatalog(); focusSearch(); };
  $('#more').onclick = () => { limit += BATCH; drawGroups(); };
  $('#recent').onclick = () => {
    savePosition();
    onlyStars = false;
    onlyRecent = true;
    toggleImport(false);
    filterCatalog();
  };
  $('#favorites').onclick = () => { onlyRecent = false; onlyStars = true; filterCatalog(); };
  $('#all').onclick = () => { onlyRecent = onlyStars = false; filterCatalog(true,onHome() && !query.value); $('#body').scrollTop = 0; };
  $('#now').onclick = () => {
    onlyRecent = onlyStars = false;
    query.value = '';
    toggleImport(false);
    filterCatalog(true, true);
  };

  function select(key, reload = true, startPlaying = true) {
    if (reload && key !== null) savePosition();
    active = key;
    const ep = key === null ? null : library[key];
    if (!ep) return home();
    video.hidden = details.hidden = $('#dock').hidden = false;
    updateNeighbors();
    $('#open').hidden = false;
    if (onHome()) startViewing();
    $('#anime').textContent = ep.anime;
    $('#title').textContent = ep.title;
    $('#now span').textContent = ep.anime + ' · ' + ep.number;
    showDescription(ep.desc);
    placeDetails();
    animate(details, [{opacity:.3},{opacity:1}]);
    if (reload) {
      try { localStorage.setItem(LAST, key); }
      catch { status('Сүүлийн ангийг хадгалж чадсангүй.', true); }
      loadEpisode(ep, startPlaying);
    }
    for (const item of root.querySelectorAll('.grid button')) {
      if (item.dataset.key === active) item.setAttribute('aria-current','true');
      else item.removeAttribute('aria-current');
    }
    updateSkip();
  }

  function render(next, chooseEpisode = true) {
    const old = library[active];
    library = next;
    readHistory();
    const groups = new Map();
    for (const [key, ep] of Object.entries(library)) {
      if (!groups.has(ep.anime)) groups.set(ep.anime, []);
      groups.get(ep.anime).push({key, ep, num:numberKey(ep.number), search:fold(ep.title)});
    }
    seriesGenres.clear();
    catalog = Array.from(groups, ([name, rows]) => {
      const addedAt = rows.reduce((latest,r)=>Math.max(latest,r.ep.addedAt || 0),0);
      const genres = [...new Set([...(pm?.genres(name) || []), ...rows.flatMap(r=>r.ep.genres || [])])];
      seriesGenres.set(name,genres);
      rows.sort((a,b) => Number(a.ep.number)-Number(b.ep.number) || collator.compare(a.ep.number,b.ep.number));
      return {name, search:fold(name), rows, genres, addedAt};
    }).sort((a,b) => collator.compare(a.name,b.name));
    const path = playmax ? location.hash.slice(1).split('?')[0] : location.pathname;
    const key = [active, setting(LAST), path, path.slice(1), path.split('/').pop()]
      .find(k => k !== null && Object.hasOwn(library,k)) ?? catalog[0]?.rows[0].key ?? null;
    if (onHome() || !chooseEpisode || !library[active]) {
      if (!onHome()) {
        stopPlayback();
        video.hidden = true;
        player.classList.remove('viewing');
        player.classList.add('home');
      }
      active = null;
      details.hidden = $('#dock').hidden = true;
      setSidebar(true);
      fillHero(key);
      if (!catalog.length) toggleImport(true);
      filterCatalog(true, !query.value && !onlyStars);
      return;
    }
    const changed = JSON.stringify(sourcesFor(old)) !== JSON.stringify(sourcesFor(library[key]));
    const reload = key !== active || changed || (!video.src && !hlsPlayer && $('#retry').hidden);
    select(key, reload, !historyByKey.get(key)?.done);
    filterCatalog(true, !query.value && !onlyStars);
  }

  // File loading only fills the editor. The user can review it before applying.
  async function stageFile(file) {
    if (!file) return;
    if (file.size > 16 * 1024 * 1024) return status('16 МБ хүртэлх файл сонгоно уу.', true);
    if (paste.value.trim() && !confirm('Оруулах талбарын бичвэрийг файлын агуулгаар солих уу?')) return;
    try {
      const data = await file.text();
      const { records, skipped } = parseImport(data);
      if (!records.size) return status('Файлаас тоглуулах холбоостой анги олдсонгүй.', true);
      paste.value = data;
      const updates = [...records.keys()].filter(key => Object.hasOwn(library, key)).length;
      status('Нэмэх ' + (records.size - updates) + ' · Шинэчлэх ' + updates +
        (skipped ? ' · Алгасах ' + skipped : '') + '. Доорх нэмэх товчийг дарна уу.');
    } catch { status('Файлыг уншиж чадсангүй.', true); }
  }

  $('#file').onchange = event => {
    const file = event.target.files[0];
    event.target.value = '';
    stageFile(file);
  };
  const importPanel = $('#import-panel');
  importPanel.ondragover = event => {
    if (!event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    importPanel.classList.add('dragging');
  };
  importPanel.ondragleave = () => importPanel.classList.remove('dragging');
  importPanel.ondrop = event => {
    importPanel.classList.remove('dragging');
    if (!event.dataTransfer.files.length) return;
    event.preventDefault();
    event.stopPropagation();
    stageFile(event.dataTransfer.files[0]);
  };

  $('#remove').onclick = () => {
    const key = active;
    const ep = library[key];
    if (!ep || !confirm(ep.anime + ' · ' + ep.title + '\nЗөвхөн энэ анги болон үзсэн хугацааг устгах уу?')) return;
    let next;
    try {
      next = readLibrary();
      if (JSON.stringify(next[key]) !== JSON.stringify(ep)) {
        refresh();
        return status('Ангийн мэдээлэл өөрчлөгдсөн тул дахин шалгана уу.', true);
      }
      delete next[key];
      localStorage.setItem(STORAGE, JSON.stringify(next));
    } catch { return status('Ангийг устгаж чадсангүй.', true); }
    readyToSave = false;
    stopPlayback();
    try {
      localStorage.removeItem(POSITION + key);
      localStorage.removeItem(PROGRESS + key);
      if (setting(LAST) === key) localStorage.removeItem(LAST);
      if (!Object.values(next).some(item => item.anime === ep.anime)) {
        favorites = readStars();
        favorites.delete(ep.anime);
        localStorage.setItem(STARS, JSON.stringify([...favorites]));
      }
    } catch { status('Үзсэн хугацааг цэвэрлэж чадсангүй.', true); }
    active = null;
    onlyStars = onlyRecent = false;
    query.value = '';
    render(next, false);
    status('Нэг анги устгалаа.');
  };

  $('#add').onclick = () => {
    const { records, skipped } = parseImport(paste.value);
    if (!records.size) {
      status('Анги олдсонгүй. path эсвэл anime_id, ангийн дугаар, MP4 эсвэл HLS холбоосоо шалгана уу.', true);
      return;
    }
    let added;
    try {
      const result = upsert(records);
      added = result.added;
      onlyRecent = onlyStars = false;
      localGenres.reset();
      query.value = '';
      render(result.next);
      if (!skipped) toggleImport(false);
      else $('#import-toggle').focus({ preventScroll:true });
    } catch {
      status('Хадгалж чадсангүй. Сул зайг шалгаж, санг цэвэрлэхийн өмнө нөөцөлнө үү.', true);
      return;
    }
    if (!skipped) paste.value = '';
    status(added + ' нэмлээ · ' + (records.size - added) + ' шинэчиллээ' + (skipped ? ' · ' + skipped + ' алгаслаа' : ''));
  };

  $('#export').onclick = () => {
    try {
      const raw = localStorage.getItem(STORAGE) ?? '{}';
      const file = new Blob([raw], { type: 'application/json' });
      const link = document.createElement('a');
      link.href = URL.createObjectURL(file);
      link.download = brand.toLowerCase() + '-episodes.json';
      link.click();
      setTimeout(() => URL.revokeObjectURL(link.href), 30000);
      status('JSON файл татаж эхэллээ.');
    } catch { status('Санг экспортолж чадсангүй.', true); }
  };

  $('#clear').onclick = () => {
    if (!confirm('Энэ сайтын бүх анги, үзсэн явц, дуртай жагсаалтыг устгах уу? Энэ үйлдлийг буцаах боломжгүй.')) return;
    try {
      onlyRecent = onlyStars = false;
      query.value = '';
      readyToSave = false;
      localStorage.removeItem(STORAGE);
      localStorage.removeItem(LAST);
      for (const key of Object.keys(localStorage)) {
        if (key.startsWith(POSITION) || key.startsWith(PROGRESS)) localStorage.removeItem(key);
      }
      favorites.clear();
      localStorage.removeItem(STARS);
    } catch { status('Санг цэвэрлэж чадсангүй.', true); return; }
    render(Object.create(null));
    status('Санг цэвэрлэлээ.');
  };

  function skipEnd() {
    const ep = library[active];
    if (!ep || video.ended || video.readyState < 1) return null;
    const t = video.currentTime;
    // A paused seek lands exactly on the inclusive end of the window.
    if (t !== skippedTo) skippedTo = null;
    for (const start of [ep.op, ep.ed]) {
      if (start !== null && t >= start && t <= start + 90 && start + 90 !== skippedTo) return start + 90;
    }
    return null;
  }
  function updateSkip() {
    skip.hidden = skipEnd() === null;
  }
  function seek(time) {
    if (video.readyState < 1) return;
    video.currentTime = Math.max(0, Math.min(time, video.duration || Infinity));
    updateSkip();
  }
  function skipSegment() {
    const end = skipEnd();
    if (end !== null) {
      skippedTo = end;
      seek(end);
    }
  }
  skip.onclick = skipSegment;
  for (const event of ['loadedmetadata', 'timeupdate', 'seeking', 'seeked', 'ended']) {
    video.addEventListener(event, updateSkip);
  }
  const canHover = matchMedia('(any-hover: hover)');
  let hideMenuTimer;
  function showMenus() {
    player.classList.remove('idle');
    $('#open').hidden = false;
    clearTimeout(hideMenuTimer);
    hideMenuTimer = setTimeout(() => {
      if (video.paused || !canHover.matches || onHome() || root.activeElement?.matches('#open:focus-visible,#browse:focus-visible')) return;
      player.classList.add('idle');
      $('#open').hidden = true;
    },2200);
  }
  video.onplaying = () => { notice(); showMenus(); };
  video.onpause = showMenus;
  // Detect the edge without placing an invisible element over native controls.
  player.addEventListener('pointermove', event => {
    if (onHome()) return;
    if (!isOpen() && event.pointerType === 'mouse' && !event.buttons && event.clientX < 30 &&
        (video.hidden || event.clientY < innerHeight - 70)) {
      setSidebar(true, true);
    }
    showMenus();
  });

  window.addEventListener('keydown', event => {
    const target = event.composedPath()[0];
    if (!player.open) {
      if (event.altKey && event.shiftKey && event.code === 'KeyE' &&
          !event.ctrlKey && !event.metaKey && !event.repeat && !event.isComposing &&
          !target.matches?.('input, textarea, select') && !target.isContentEditable) {
        event.preventDefault();
        enterPlayer();
      }
      return;
    }
    if (target === query && event.key === 'Escape') return;
    if ((event.ctrlKey || event.metaKey) && !event.altKey && event.key.toLowerCase() === 'k' && !event.isComposing) {
      event.preventDefault();
      event.stopPropagation();
      if (onHome() && !$('#pm').hidden) { $('#pm-search').focus(); $('#pm-search').select(); }
      else if (catalog.length) focusSearch();
      else paste.focus();
      return;
    }
    if (target === $('#volume') && event.key.startsWith('Arrow')) return;
    if (event.ctrlKey || event.altKey || event.metaKey || event.isComposing ||
        target.matches?.('input:not([type="range"]), textarea, select') || target.isContentEditable) return;
    if (target === scrub && event.key.startsWith('Arrow')) return;
    const key = event.key.toLowerCase();
    if (onHome() && !$('#pm').hidden) {
      if (key === '/') {
        event.preventDefault();
        event.stopPropagation();
        $('#pm-search').focus();
        $('#pm-search').select();
      }
      return;
    }
    if (onHome() && key !== '/') return;
    if (key === '/' && onHome() && !catalog.length) return;
    if (key === '/') {
      event.preventDefault();
      event.stopPropagation();
      focusSearch();
      return;
    }
    if (![' ', 'arrowleft', 'arrowright', 'm', 's', 'n', 'p'].includes(key)) return;
    event.preventDefault();
    event.stopPropagation();
    if (event.repeat && !key.startsWith('arrow')) return;
    if (key === 'm') return setSidebar(!isOpen());
    if (active === null) return;
    if (key === ' ') video.paused ? play() : video.pause();
    if (key === 'arrowleft') seek(video.currentTime - 10);
    if (key === 'arrowright') seek(video.currentTime + 10);
    if (key === 's') skipSegment();
    if (key === 'n') goTo(followingKey);
    if (key === 'p') goTo(priorKey);
  }, true);

  function refresh() {
    try {
      render(readLibrary());
      sidebar.classList.remove('invalid');
    } catch {
      setSidebar(true);
      sidebar.classList.add('invalid');
      if (onHome()) { fillHero(null); toggleImport(true); }
      status('Санг уншиж чадсангүй. Цэвэрлэхээс өмнө Нөөцлөх дарж нөөцөлнө үү.', true);
    }
  }
  window.addEventListener('storage', event => {
    if (event.key === THEME || event.key === null) applyTheme(setting(THEME));
    if (event.key === STARS || event.key === null) {
      favorites = readStars();
      if (player.open) filterCatalog(false);
    }
    if (event.key?.startsWith(PROGRESS) && player.open) {
      const key = event.key.slice(PROGRESS.length);
      if (library[key] && key !== active) {
        reloadProgress(key);
        updateSeriesLabel(library[key].anime);
        if (onHome() && featured === key) fillHero(key);
        if (onlyRecent) drawRecent();
        else for (const item of root.querySelectorAll('.grid button')) decorateEpisode(item);
      }
    }
    if (event.key === STORAGE || event.key === null) {
      if (event.newValue === null) readyToSave = false;
      if (player.open) {
        if (active !== null && event.newValue !== null) {
          try { if (!Object.hasOwn(JSON.parse(event.newValue), active)) readyToSave = false; }
          catch { /* refresh reports malformed storage. */ }
        }
        refresh();
      }
    }
  });

  function mount() {
    const page = document.documentElement;
    if (!page || host.isConnected) return;
    page.append(host);
    // Observe only direct children. A site's replacement of the body or
    // removal of the launcher must not leave the player permanently hidden.
    const observer = new MutationObserver(() => {
      if (host.isConnected) return;
      if (player.open) browse();
      page.append(host);
    });
    observer.observe(page, { childList: true });
  }

  function enterPlayer() {
    if (player.open) return;
    pm?.prepare();
    player.showModal();
    $('#launch').hidden = true;
    pausedSiteVideo = null;
    for (const media of document.querySelectorAll('video,audio')) {
      if (media.paused) continue;
      if (media.localName === 'video' && media.clientWidth > (pausedSiteVideo?.clientWidth || 0)) {
        pausedSiteVideo = media;
      }
      media.pause();
    }
    home();
    pm?.show(!!document.querySelector('.user-control .auth-info strong') || (!catalog.length && !!document.querySelector('.media-grid,.carousel-container')));
  }

  function browse() {
    if (!keyHelp.hidden) keys.click();
    pm?.stop();
    savePosition();
    stopPlayback();
    player.close();
    pausedSiteVideo = null;
    $('#launch').hidden = false;
  }

  $('#retry').onclick = () => { if (library[active]) select(active); };
  $('#site-video').onclick = () => {
    const original = pausedSiteVideo;
    browse();
    if (original?.isConnected) original.play().catch(() => {});
  };
  $('#launch').onclick = enterPlayer;
  $('#back').onclick = browse;
  player.oncancel = event => {
    event.preventDefault();
    if (!keyHelp.hidden) return $('#keys-close').click();
    if (!onHome()) return isOpen() ? setSidebar(false) : home();
    if (!$('#pm').hidden) return pm?.back() || browse();
    if (catalog.length && sidebar.classList.contains('editing')) return toggleImport(false);
    browse();
  };
  // Playmax catalog, episode picker and on-demand import.
  function setupPlaymax() {
    const anime = '#/anime';
    const all = '#/media/1/all/all/all/new';
    const route = () => location.hash.split('?')[0];
    const account = () => {
      for (const el of document.querySelectorAll('.user-control .auth-info strong')) {
        const id = el.textContent.trim();
        if (/^\d{1,18}$/.test(id)) return id;
      }
      return '';
    };
    const panel = $('#pm');
    const search = $('#pm-search');
    const sync = $('#pm-sync');
    const grid = $('#pm-grid');
    const info = $('#pm-info');
    const auto = new Map();
    // The home page displays episode subtitles, while the catalog uses series titles.
    // Match only a shared poster asset, never the subtitle or a fuzzy title.
    const latestArt = new Map();
    const artworkKey = url=>url?.replace(/[-_](?:h|v|b|p|hewtee|hevtee|bosoo)(?=\.(?:webp|jpe?g|png|avif)$)/i,'');
    function readLatest() {
      const links = document.querySelectorAll('.carousel-container .video-card');
      const fresh = [];
      for (const node of links) {
        if (!/^шинээр нэмэгдсэн/.test(section(node))) continue;
        const key = artworkKey(poster(node.querySelector('img.thumb-img')));
        if (key) fresh.push(key);
      }
      if (!fresh.length) return;
      latestArt.clear();
      for (const key of fresh) if (!latestArt.has(key)) latestArt.set(key,latestArt.size);
    }
    let owner = '', storeKey = '', group = 'all', limit = 36, task = null;
    let selected = null, backScroll = 0, releaseSearch = null;
    const detail = $('#pm-detail');
    const episodes = $('#pm-episodes');
    const status = $('#pm-message');
    const mediaId = () => new URLSearchParams(location.hash.split('?')[1] || '').get('media');
    const listed = row => !!(row.catalog || row.cover || row.count || row.year || row.genres?.length);
    let lastPick = null, debounce, dirty = false, failure = false;
    function safePoster(path) {
      if (typeof path !== 'string' || !path || path.length > 2048) return '';
      try {
        const url = new URL(path, location.origin);
        if (url.protocol === 'https:' && /^(www\.)?playmax\.mn$/.test(url.hostname) &&
            url.pathname.startsWith('/uploaded/images/') && !url.username && !url.password && !url.port &&
            /\.(?:png|jpe?g|webp|avif)$/i.test(url.pathname)) return url.origin + url.pathname;
      } catch { /* A card without a poster still opens. */ }
      return '';
    }
    function poster(img) {
      if (!img) return '';
      const bg = img.style.backgroundImage.match(/^url\(["']?([^"')]+)["']?\)$/i)?.[1];
      return safePoster(img.getAttribute('data-src')) || safePoster(img.currentSrc) ||
        safePoster(img.getAttribute('src')) || safePoster(bg);
    }
    // Some older Playmax uploads have unrelated filenames for the two orientations.
    const pairedArtwork = new Map([
      ['1-243-seiin-high-school-boys-volleyball-club-1270x-659d1078e1e0e.webp',
       '/uploaded/images/2024/Jan/1-136800381-442988580052478-8215484082187595226-n-659d10779c941.webp']
    ]);
    function portraitVariant(url) {
      if (!url) return '';
      const pair = pairedArtwork.get(url.split('/').pop());
      if (pair) return safePoster(pair);
      const path = url.replace(/([-_])(h|hewtee|hevtee)(?=\.(?:png|jpe?g|webp|avif)$)/i,
        (_,separator,tag)=>separator+(tag.length === 1 ? 'b' : 'bosoo'));
      return path === url ? '' : path;
    }
    const failedArt = new Map();
    const wideArt = new Set();
    let saveArt;
    function displayArt(row,box,large = false) {
      if (!row) return;
      const cover = safePoster(row.cover), thumb = safePoster(row.thumb);
      const hint = safePoster(row.posterHint);
      const candidates = [...new Set([portraitVariant(cover),cover,safePoster(row.portrait),
        portraitVariant(hint),hint,portraitVariant(thumb),thumb].filter(Boolean))];
      if (!candidates.length) return;
      const image = document.createElement('img');
      image.alt = '';
      image.loading = 'lazy';
      image.decoding = 'async';
      image.referrerPolicy = 'no-referrer';
      const current = ()=>auto.get(row.key) === row && box.isConnected;
      let candidate, wide;
      function show(url, landscape) {
        image.onload = null;
        image.onerror = ()=>{
          box.classList.remove('ready','wide');
          box.style.removeProperty('--backdrop');
          wideArt.delete(url);
          failedArt.set(url,Date.now()+60000);
          image.remove();
        };
        if (image.src !== url) image.src = url;
        if (large) {
          if (landscape) {
            box.style.setProperty('--backdrop','url('+JSON.stringify(url)+')');
            box.classList.add('wide');
          }
          box.classList.add('ready');
        }
        image.dataset.loaded = '';
      }
      function next() {
        while ((candidate = candidates.shift())) {
          if (failedArt.get(candidate) > Date.now()) continue;
          if (wideArt.has(candidate)) { wide ||= candidate; continue; }
          image.src = candidate;
          return;
        }
        if (wide) show(wide,true);
        else image.remove();
      }
      image.onerror = ()=>{
        if (!current()) return;
        failedArt.set(candidate,Date.now()+60000);
        next();
      };
      image.onload = ()=>{
        if (!current()) return;
        const {naturalWidth:w,naturalHeight:h} = image;
        if (w <= 1 || h <= 1) return image.onerror();
        if (w >= h) {
          wideArt.add(candidate);
          wide ||= candidate;
          return next();
        }
        show(candidate,false);
        // Persist a working alternate only after decoding. Keep the source and playback ID intact.
        if (candidate !== cover && candidate !== row.portrait && owner === account()) {
          update(row.key,{portrait:candidate});
          clearTimeout(saveArt);
          saveArt = setTimeout(flush,400);
        }
      };
      box.append(image);
      next();
    }
    const titleKey = name => name.normalize('NFKC').trim().replace(/\s+/g,' ').toLowerCase();
    const posterTitle = name=>titleKey(name).replace(/\s*\|\s*/g,'|');
    const hintsByTitle = new Map();
    function rememberPoster(name,path,id) {
      if (!path || !name || name.length > 260) return;
      const key = posterTitle(name);
      const previous = hintsByTitle.get(key);
      if (id && previous?.id && previous.id !== id) {
        hintsByTitle.set(key,null);
        return;
      }
      if (previous === null) return;
      hintsByTitle.set(key,{path,id:id || previous?.id});
      const row = auto.get('t:'+titleKey(name)) ||
        (!id && name.includes('|') && [...auto.values()].find(r=>posterTitle(r.name) === key));
      if (row) attachHint(row);
    }
    function attachHint(row) {
      if (row.unknown) return;
      const hint = hintsByTitle.get(posterTitle(row.name));
      if (!hint || (hint.id && row.media && hint.id !== String(row.media))) return;
      if (hint.path !== row.cover && hint.path !== row.thumb && hint.path !== row.portrait) update(row.key,{posterHint:hint.path});
    }
    function readSearchPoster(img) {
      const item = img.closest('.search-item');
      if (!item || !owner || owner !== account() || !img.naturalWidth || img.naturalHeight <= img.naturalWidth) return;
      const title = [...item.childNodes].filter(n=>n.nodeType === Node.TEXT_NODE).map(n=>n.textContent).join('').trim();
      rememberPoster(title,poster(img));
    }
    document.addEventListener('load',event=>{
      if (!event.target?.matches?.('.search-item img')) return;
      readSearchPoster(event.target);
      if (dirty) { flush(); if (!task) draw(); }
    },true);
    const validId = id => /^\d{1,12}$/.test(String(id));
    const isOnline = () => player.open && onHome() && !panel.hidden;
    const filter = genrePicker($('#pm-genres'),true,loadGenre=>{
      if (selected) leaveDetail();
      limit = 36;
      $('#body').scrollTop = 0;
      if (loadGenre && task && !selected) task.cancel = true;
      const path = genrePath() || (group === 'latest' && !filter.value ? all : '');
      if (loadGenre && path && owner && (route() !== path || !items().length) && (group === 'all' || group === 'latest') &&
          (!task || task.cancel)) run(null,'',false,false,path,true);
      else draw();
    });
    function genrePath() {
      const id = genreRoutes.get(filter.value);
      return id ? '#/media/1/'+id+'/all/all/new' : '';
    }
    function mergeGenres(key, values) {
      const row = auto.get(key);
      if (!row || !values?.length) return;
      const old = row.genres || [];
      const next = [...new Set([...old,...values])];
      if (next.length !== old.length) update(key,{genres:next});
    }
    function readRoutes() {
      for (const link of document.querySelectorAll('a[href^="#/media/1/"]')) {
        const id = link.getAttribute('href').match(/^#\/media\/1\/(\d{1,5})\/all\/all\/new$/)?.[1];
        const [name] = readGenres({genre:link.textContent});
        if (!id || id === '9' || !name || restricted.test(link.textContent) || !link.classList.contains('btn')) continue;
        genreRoutes.set(name, Number(id));
        genresByKey.set(genreKey(name),name);
      }
    }
    function changeAccount() {
      const id = account();
      if (owner === id) return;
      resetDetail();
      owner = id;
      storeKey = 'easymax_pm_v1:' + id;
      auto.clear();
      clearTimeout(saveArt);
      failedArt.clear();
      wideArt.clear();
      hintsByTitle.clear();
      latestArt.clear();
      streams.clear();
      posters.clear();
      captureCount();
      lastPick = null;
      dirty = failure = false;
      group = 'all';
      filter.reset();
      search.value = info.textContent = '';
      limit = 36;
      if (owner) {
        try {
          const data = JSON.parse(setting(storeKey) || '[]');
          if (!Array.isArray(data)) throw Error();
          for (const row of data) {
            if (typeof row?.key === 'string' && typeof row.name === 'string' && row.name) {
              row.genres = readGenres(row);
              auto.set(row.key,row);
            }
          }
        } catch { failure = true; }
      }
      draw();
    }
    function flush() {
      if (!dirty || !owner || account() !== owner || failure) return;
      try {
        localStorage.setItem(storeKey, JSON.stringify([...auto.values()]));
        dirty = false;
      } catch { failure = true; }
    }
    function update(key, patch) {
      const item = auto.get(key) || {key};
      for (const field of Object.keys(patch)) {
        if (patch[field] != null && patch[field] !== '' && patch[field] !== item[field]) {
          item[field] = patch[field];
          dirty = true;
        }
      }
      auto.set(key,item);
      return item;
    }
    function section(card) {
      const rail = card.closest('.carousel-container');
      const parent = card.closest('section,.media-list,.p-sidebar');
      return (rail?.previousElementSibling?.querySelector('span')?.textContent || rail?.previousElementSibling?.textContent ||
        parent?.querySelector('h1,h2,h3')?.textContent || '').trim().toLowerCase();
    }
    function cardId(card) {
      const href = card.getAttribute('href') || '';
      const id = card.dataset.mediaId || card.dataset.animeId ||
        (/^(?:#\/|\/#\/|https:\/\/(?:www\.)?playmax\.mn\/#\/)/.test(href) &&
          href.match(/[?&]media=(\d+)(?:&|$)/)?.[1]);
      return validId(id) ? id : null;
    }
    function readCard(card) {
      const foreign = card.closest('.info-container');
      if (foreign) return null;
      const isGrid = card.matches('.media-item');
      const img = isGrid ? card.querySelector('img.poster') || card.querySelector('img[data-src]') : card.querySelector('img.thumb-img');
      const picture = poster(img);
      const ep = card.querySelector('.ep-number')?.textContent.match(/\d+(?:\.\d+)?/)?.[0];
      const label = isGrid ? card.closest('.media-list')?.previousElementSibling?.querySelector('h1,h2')?.textContent?.trim().toLowerCase() || '' : section(card);
      const seen = /үргэлжлүүлэх|үзсэн түүх/.test(label);
      const tags = isGrid ? [...card.querySelectorAll('.tag')].map(t=>t.textContent.trim()) : [];
      const age = Number(tags.find(t => /нас/i.test(t))?.match(/\d+/)?.[0] || 0);
      if (age >= 18 || restricted.test(label) || tags.some(t=>restricted.test(t))) return null;
      const genres = isGrid ? tags.map(t=>genresByKey.get(genreKey(t))).filter(Boolean) :
        label.split(/[,/]/).map(t=>genresByKey.get(genreKey(t))).filter(Boolean);
      if (!isGrid && !ep && /^(онцлох|их үзэлттэй|дахин төрөлт|шинэ анимчдад|мөрдлөгө|өөр ертөнцөд өрнөдөг|урт үргэлжилсэн|сүнс|монгол|гардан тулаан|сүйрэл|хуучны дурсамж сэргээм)$/.test(label)) {
        genres.push(label[0].toUpperCase()+label.slice(1));
      }
      let name = isGrid ? card.querySelector('h2')?.textContent :
        (card.querySelector('.txt-desc-scale')?.previousElementSibling?.textContent || (!ep && img?.alt));
      name = clean(name).slice(0,260);
      // An episode thumbnail's alt can be its subtitle, not the series name.
      if (!isGrid && /^(?:\d+\s*[-–]?\s*р\s*(?:анги|тойрог|хэсэг)|episode\s+\d+)(?:\s|$)/i.test(name)) name = '';
      if (!name && !((seen || /таалагдсан|дуртай|хадгалсан|дараа үзэх|миний жагсаалт/.test(label)) && picture)) return null;
      const key = name ? 't:' + titleKey(name) : 'p:' + picture;
      const count = tags.find(t => /\d+\s*анги/i.test(t));
      const year = tags.find(t => /\d{4}\s*он/i.test(t));
      return {key, name, picture, ep, seen, count, year, isGrid, genres, media:isGrid ? cardId(card) : null,
        liked:/таалагдсан контент|дуртай/.test(label), saved:/хадгалсан|дараа үзэх|миний жагсаалт/.test(label)};
    }
    // Match a horizontal thumbnail to its title once a carousel or hover reveals it.
    function collect(newNodes = null) {
      if (!owner || owner !== account()) return;
      const path = route();
      if (path !== anime && !path.startsWith('#/media/1/')) return;
      if (path === anime) { readRoutes(); readLatest(); }
      const categoryId = path.match(/^#\/media\/1\/(\d+)\//)?.[1];
      if (categoryId === '9') return;
      const category = categoryId && [...genreRoutes].find(([,id])=>String(id)===categoryId)?.[0];
      const byImage = new Map();
      for (const r of auto.values()) if (r.thumb && !r.unknown && (listed(r) || r.seen || r.siteLike || r.siteSave)) byImage.set(r.thumb,r.key);
      const cards = newNodes || [...document.querySelectorAll('.media-grid .media-item,.carousel-container .video-card')];
      // Resolve image aliases before reading the newest-first history.
      const start = newNodes ? Math.max(0,items().length - cards.length) : 0;
      const known = cards.map((el,index)=>{
        const card = readCard(el);
        if (card?.isGrid && (path === all || (category && path.endsWith('/all/all/new')))) card.rank = start + index;
        return card;
      }).filter(Boolean);
      for (const c of known) if (!c.isGrid && c.picture && c.name) byImage.set(c.picture,c.key);
      const ranked = new Set();
      let rank = 0;
      for (const c of known) {
        const {name, picture, ep, seen, count, year, isGrid} = c;
        if (!isGrid && !seen && !c.liked && !c.saved && !c.genres.length && !auto.has(c.key)) continue;
        const key = name ? c.key : byImage.get(picture) || c.key;
        const alias = byImage.has(picture) && !isGrid ? 'p:' + picture : null;
        if (name && alias) {
          byImage.set(picture,key);
          const old = auto.get(alias);
          if (old) {
            auto.delete(old.key);
            const {key:unused, name:temp, unknown, ...rest} = old;
            update(key,{...rest,...auto.get(key), seen:rest.seen || auto.get(key)?.seen});
            dirty = true;
          }
        }
        const existing = auto.get(key);
        const row = update(key,{catalog:isGrid || null,media:c.media || (isGrid && posters.get(picture)?.key === key ? posters.get(picture).id : null),name:name || existing?.name || ('Үзсэн анги' + (ep ? ' ' + ep : '')),
          unknown:!name && !existing?.name ? true : name ? false : existing.unknown,
          cover:isGrid ? picture : null, thumb:isGrid ? null : picture, count, year, newRank:category ? null : c.rank,
          siteLike:c.liked || null, siteSave:c.saved || null});
        if (isGrid && category) c.genres.push(category);
        if (category && c.rank != null && row.ranks?.[categoryId] !== c.rank) {
          update(key,{ranks:{...row.ranks,[categoryId]:c.rank}});
        }
        const meta = posters.get(picture);
        attachHint(row);
        if (meta?.key === key) c.genres.push(...(meta.genres || []));
        mergeGenres(key,c.genres);
        if (seen && !ranked.has(key)) {
          ranked.add(key);
          update(row.key,{seen:true,rank:rank++,episode:ep});
        }
      }
      const media = new URLSearchParams(location.hash.split('?')[1] || '').get('media');
      if (!task && lastPick && media !== lastPick.previous && validId(media) && Date.now()-lastPick.time < 9000 && auto.has(lastPick.key)) {
        const row = update(lastPick.key,{media});
        const eps = document.querySelectorAll('.info-container .ep-list-item').length;
        if (eps) update(row.key,{available:eps});
      }
      if (dirty) {
        flush();
        draw();
      }
    }
    const hints = {
      all:'Постер дарж тоглуулна. Дугаараар сонгох бол «Ангиуд» дарна уу.',
      seen:'Playmax-ийн «Үргэлжлүүлэх» хэсгээс олдсон ангиуд. Нэргүй ангийг постероор нь танина.',
      like:'Од дарж EasyMAX-д дуртай цувралаа хадгална. Сайтын таалагдсан жагсаалт илэрвэл энд нэмэгдэнэ.',
      save:'Тууз дарж дараа үзэх цувралаа хадгална. Сайтын хадгалсан жагсаалт илэрвэл энд нэмэгдэнэ.'
    };
    function draw() {
      const phrase = fold(search.value);

      if (!isOnline()) return;
      const candidates = [...auto.values()].filter(r => {
        if (group === 'seen' && !r.seen) return false;
        if (group === 'like' && !(r.like ?? r.siteLike)) return false;
        if (group === 'save' && !(r.save ?? r.siteSave)) return false;
        if ((group === 'all' || group === 'latest') && (!listed(r) || r.unknown)) return false;
        return true;
      });
      filter.paint(candidates,group === 'latest' || group === 'seen');
      const numeric = text=>Number(String(text || '').match(/\d+/)?.[0] || 0);
      const id = genreRoutes.get(filter.value);
      const rank = r=>{
        const homeIndex = latestArt.get(artworkKey(r.thumb)) ?? latestArt.get(artworkKey(r.cover));
        if (homeIndex != null) return homeIndex;
        return latestArt.size + ((id && r.ranks?.[id]) ?? r.newRank ?? Infinity);
      };
      const list = candidates.filter(r=>filter.accepts(r.genres) && (group !== 'latest' || Number.isFinite(rank(r))) &&
        (!phrase || fold(r.name + ' ' + (r.year || '')).includes(phrase)));
      if (group === 'seen') list.sort((a,b)=>(a.rank ?? Infinity)-(b.rank ?? Infinity));
      else if (group === 'latest') {
        list.sort((a,b)=>rank(a)-rank(b));
      }
      else if (filter.order === 'year') list.sort((a,b)=>numeric(b.year)-numeric(a.year) || collator.compare(a.name,b.name));
      else if (filter.order === 'count') list.sort((a,b)=>numeric(b.available || b.count)-numeric(a.available || a.count) || collator.compare(a.name,b.name));
      else if (filter.order === 'az') list.sort((a,b)=>collator.compare(b.name,a.name));
      else list.sort((a,b)=>collator.compare(a.name,b.name));
      if (!task) sync.innerHTML = icon('sync') + (genrePath() ? 'Төрлийг синк хийх' : 'Бүгдийг синк хийх');
      panel.classList.toggle('zero',!list.length);
      $('#pm h1').textContent = search.value.trim() ? 'Хайлтын үр дүн' : $('#pm-tabs [data-group="'+group+'"]').textContent;
      $('#pm-count').textContent = list.length + (group === 'seen' ? ' үзсэн' : ' анимэ');
      $('#pm-hint').textContent = failure ? 'Санг хадгалж чадсангүй. Хөтчийн сул зайг шалгана уу.' :
        !owner ? 'Playmax-д нэвтэрсний дараа сангаа нээнэ үү.' :
        !list.length && task ? 'Каталогийг уншиж байна…' :
        !list.length && phrase ? 'Илэрц олдсонгүй.' :
        !list.length && filter.value ? 'Тохирох анимэ олдсонгүй. «Бүх төрөл» сонгох эсвэл каталогоо синк хийнэ үү.' :
        !list.length && group === 'latest' ? 'Шинээр нэмэгдсэн анимэг харахын тулд каталогоо синк хийнэ үү.' :
        !list.length && group === 'all' ? 'Эхлэхийн тулд «Бүгдийг синк хийх» дарна уу.' : (list.length ? '' : hints[group]);
      for (const tab of root.querySelectorAll('#pm-tabs button')) tab.setAttribute('aria-pressed',String(tab.dataset.group === group));
      sync.disabled = !owner && !task;
      const fragment = document.createDocumentFragment();
      for (const row of list.slice(0,limit)) {
        const index = fragment.childElementCount;
        const card = document.createElement('div');
        card.className = 'pm-card';
        const open = button('',()=>run(row),'pm-show');
        open.title = [row.name,...(row.genres || []),'Тоглуулах'].join(' · ');
        open.setAttribute('aria-expanded',String(row === selected));
        const art = document.createElement('div');
        art.className = 'pm-picture';
        art.append(cover(row.name,false));
        displayArt(row,art,true);
        const name = document.createElement('strong');
        name.textContent = row.name;
        const meta = document.createElement('small');
        meta.textContent = [group === 'seen' && row.episode ? row.episode+'-р анги' :
          row.available ? row.available+' анги' : row.count, row.year,
          group === 'like' || group === 'save' ? (row[group] ? 'EasyMAX' : 'Playmax') : ''].filter(Boolean).join(' · ');
        open.append(art,name,meta);
        const marks = document.createElement('div');
        marks.className = 'pm-marks';
        for (const field of ['like','save']) {
          const star = field === 'like';
          const activeFlag = !!(row[field] ?? row[star ? 'siteLike' : 'siteSave']);
          const mark = button('',()=>{
            if (account() !== owner || !owner) return changeAccount();
            update(row.key,{[field]:!activeFlag});
            flush();
            draw();
            grid.children[index]?.querySelectorAll('.pm-marks button')[star ? 0 : 1]?.focus({preventScroll:true});
          });
          mark.setAttribute('aria-pressed',String(activeFlag));
          mark.title = (star ? 'Дуртай' : 'Хадгалсан') + (activeFlag ? ' жагсаалтаас хасах' : ' жагсаалтад нэмэх');
          mark.setAttribute('aria-label',mark.title + ' · ' + row.name);
          mark.innerHTML = star ? '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="m12 2 3 6.3 7 1-5 5 1.2 7L12 18l-6.2 3.3L7 14.3l-5-5 7-1z"/></svg>' :
            '<svg aria-hidden="true" viewBox="0 0 24 24"><path d="M5 21V4q0-1 1-1h12q1 0 1 1v17l-7-5z"/></svg>';
          marks.append(mark);
        }
        card.append(open,marks);
        if (!row.unknown) {
          const choose = button('Ангиуд',()=>run(row,'list'),'pm-choose');
          choose.insertAdjacentHTML('afterbegin',icon('list'));
          choose.setAttribute('aria-label',row.name + ' · Ангиуд');
          card.append(choose);
        }
        fragment.append(card);
      }
      grid.replaceChildren(fragment);
      $('#pm-more').hidden = list.length <= limit;
    }
    // Only index episode records and exact series metadata from Playmax's own JSON.
    // No endpoints are guessed, no requests are replayed and the original response stays intact.
    const capture = $('#pm-capture');
    const streams = new Map(), posters = new Map();
    capture.checked = setting('easymax_pm_json') !== 'off';
    capture.onchange = () => {
      try { localStorage.setItem('easymax_pm_json',capture.checked ? 'on' : 'off'); } catch {}
      if (!capture.checked) { streams.clear(); posters.clear(); hintsByTitle.clear(); }
      captureCount();
      draw();
    };
    const sourceOK = raw => {
      try {
        const url = new URL(raw);
        return url.protocol === 'https:' && /(^|\.)playmax\.mn$/i.test(url.hostname);
      } catch { return false; }
    };
    function captureCount() {
      let n = 0;
      for (const records of streams.values()) n += records.size;
      $('#pm-found').textContent = capture.checked ? ' · ' + n : '';
    }
    captureCount();
    function inspect(data, user) {
      if (!user || !capture.checked || user !== account()) return;
      changeAccount();
      const stack = [data];
      let budget = 30000;
      while (stack.length && budget-- > 0) {
        const obj = stack.pop();
        if (!obj || typeof obj !== 'object') continue;
        if (Number(obj.age) >= 18 || obj.adult === true) continue;
        for (const val of Object.values(obj)) {
          if (val && typeof val === 'object' && stack.length < 30000) stack.push(val);
        }
        const id = clean(obj.anime_id ?? obj.media_id ?? obj.id);
        if (!validId(id)) continue;
        if (obj.number == null) {
          const name = clean(obj.atitle || obj.title || obj.name);
          const path = safePoster(obj.poster) || safePoster(obj.cover) || safePoster(obj.image);
          if (name && path) {
            rememberPoster(name,path,id);
            const key = 't:' + titleKey(name);
            const genres = readGenres(obj);
            posters.set(path,{key,id,genres});
            if (auto.get(key)?.cover === path) mergeGenres(key,genres);
            if (auto.get(key)?.cover === path) update(key,{media:id});
          }
          continue;
        }
        if (!validId(obj.anime_id) || !(obj.download_link || obj.vid1 || obj.vid2 || obj.vid3)) continue;
        const name = clean(obj.atitle);
        if (!name && !(selected && String(selected.media || mediaId()) === id)) continue;
        const key = name ? 't:' + titleKey(name) : selected.key;
        if (obj.path && typeof obj.path !== 'string' && typeof obj.path !== 'number') continue;
        const entry = normalize({...obj,atitle:name || selected.name});
        if (!entry || !/^\d+(?:\.\d+)?$/.test(clean(obj.number))) continue;
        const [path,ep] = entry;
        mergeGenres(key,ep.genres);
        if (!streams.has(key)) streams.set(key,new Map());
        streams.get(key).set(path,{ep,id,at:Date.now()});
        if (auto.has(key) && !auto.get(key).media) update(key,{media:id});
      }
      captureCount();
      const changed = dirty;
      flush();
      if (changed && !task) draw();
    }
    function watchJSON() {
      const max = 6 * 1024 * 1024;
      const parse = (value,user) => {
        try {
          if (typeof value === 'string') {
            if (value.length > max || !/^\s*[\[{]/.test(value)) return;
            value = JSON.parse(value);
          }
          inspect(value,user);
        } catch { /* Optional metadata must never interrupt the host. */ }
      };
      try {
        const original = window.fetch;
        if (typeof original === 'function') window.fetch = function(...args) {
          const result = Reflect.apply(original,this,args);
          try {
            const user = capture.checked && account();
            if (user) result.then(res=>{
              if (!res.ok || !sourceOK(res.url) || !/json/i.test(res.headers.get('content-type')) ||
                  Number(res.headers.get('content-length')) > max) return;
              return res.clone().text().then(text=>parse(text,user));
            }).catch(()=>{});
          } catch {}
          return result;
        };
      } catch {}
      try {
        const proto = XMLHttpRequest.prototype;
        const send = proto.send;
        proto.send = function(...args) {
          try {
            const user = capture.checked && account();
            if (user) this.addEventListener('loadend',()=>{
              try {
                if (this.status < 200 || this.status >= 300 || !sourceOK(this.responseURL)) return;
                if (Number(this.getResponseHeader('content-length')) > max) return;
                if (this.responseType === 'json') parse(this.response,user);
                else if ((!this.responseType || this.responseType === 'text') &&
                  /json|text\/plain/i.test(this.getResponseHeader('content-type'))) parse(this.responseText,user);
              } catch {}
            },{once:true});
          } catch {}
          return Reflect.apply(send,this,args);
        };
      } catch {}
    }
    watchJSON();


    const pause = ms => new Promise(resolve => setTimeout(resolve,ms));
    const items = () => [...document.querySelectorAll('.media-grid .media-item')];
    const more = () => [...document.querySelectorAll('.pagination button')].find(b =>
      b.textContent.trim() === 'Цааш' && !b.disabled && !b.hidden);
    function find(row) {
      if (!row) return null;
      if (route() === anime && row.thumb && (!listed(row) || row.unknown)) {
        for (const el of document.querySelectorAll('.carousel-container .video-card')) {
          const card = readCard(el);
          if (card && card.picture === row.thumb && (!card.ep || (row.unknown && card.seen))) return el;
        }
      }
      if (route().startsWith('#/media/1/')) {
        return items().find(el=>titleKey(el.querySelector('h2')?.textContent || '') === row.key.slice(2));
      }
      return null;
    }
    function resetDetail() {
      if (task) task.cancel = true;
      releaseSearch?.();
      selected = null;
      detail.hidden = true;
      episodes.replaceChildren();
    }
    function leaveDetail() {
      resetDetail();
      info.textContent = '';
      draw();
      $('#body').scrollTop = backScroll;
    }
    function cached(row) {
      const records = new Map();
      if (capture.checked) for (const [key,{ep,at,id}] of streams.get(row.key) || []) {
        if (Date.now()-at < 600000 && (!row.media || id === String(row.media))) records.set(key,ep);
      }
      return records;
    }
    function local(row) {
      const result = new Map();
      if (!row.unknown) for (const [key,ep] of Object.entries(library)) {
        if ('t:' + titleKey(ep.anime) === row.key) result.set(key,ep);
      }
      return result;
    }
    function pick(records,number) {
      const entries = [...records].sort((a,b)=>Number(a[1].number)-Number(b[1].number));
      return entries.find(([,ep])=>numberKey(ep.number) === numberKey(number)) || (!number && entries[0]);
    }
    let retrySaved = null;
    function recover(key) {
      const retry = retrySaved;
      retrySaved = null;
      if (!retry || retry.key !== key || !capture.checked || !owner || account() !== owner ||
          auto.get(retry.row.key) !== retry.row || !player.open) return false;
      home();
      show(true);
      streams.delete(retry.row.key);
      captureCount();
      run(retry.row,retry.number,false,true);
      return true;
    }
    function playRecords(row,records,number,saved = false) {
      const pair = pick(records,number);
      if (!pair) return false;
      let [key,ep] = pair;
      retrySaved = saved ? {row,key,number:ep.number} : null;
      let next;
      try {
        next = readLibrary();
        const additions = new Map();
        for (const [path,item] of records) {
          const previous = next[path];
          if (previous && (titleKey(previous.anime) !== titleKey(item.anime) ||
              numberKey(previous.number) !== numberKey(item.number))) continue;
          const genres = [...new Set([...(item.genres || []),...(row.genres || [])])];
          additions.set(path,genres.length ? {...item,genres} : item);
        }
        if (!additions.has(key)) throw Error();
        next = upsert(additions).next;
      } catch {
        // Never clobber a conflicting manual record or corrupt storage.
        next = Object.assign(Object.create(null),library);
        key = 'pm-temp:' + key;
        next[key] = ep;
      }
      update(row.key,{lastNumber:ep.number});
      flush();
      for (const media of document.querySelectorAll('video,audio')) {
        if (!media.paused) {
          if (media.localName === 'video') pausedSiteVideo = media;
          media.pause();
        }
      }
      show(false);
      render(next,false);
      select(key);
      if (key.startsWith('pm-temp:')) notice('Санд хадгалж чадсангүй. Түр тоглуулж байна.');
      return true;
    }
    // Prevent the site's player from playing over EasyMAX after a late response.
    document.addEventListener('play',e=>{
      if (!player.open || onHome() || !(e.target instanceof HTMLMediaElement)) return;
      if (e.target.localName === 'video') pausedSiteVideo = e.target;
      e.target.pause();
    },true);
    function available() {
      return [...document.querySelectorAll('.info-container .ep-list-item')].map(node=>{
        const label = node.querySelector('h3')?.textContent.trim() || node.textContent.trim();
        return {node,label,number:label.match(/\d+(?:\.\d+)?/)?.[0]};
      }).filter(item=>item.number).sort((a,b)=>Number(a.number)-Number(b.number));
    }
    function choices(row,entries) {
      const numbers = new Set(entries.map(item=>clean(item.number)));
      for (const ep of local(row).values()) numbers.add(clean(ep.number));
      for (const ep of cached(row).values()) numbers.add(clean(ep.number));
      const buttons = [...numbers].sort((a,b)=>Number(a)-Number(b)).map(n=>{
        const b = button(n,()=>run(row,n));
        b.title = 'Анги ' + n;
        b.setAttribute('aria-label',b.title);
        return b;
      });
      episodes.replaceChildren(...buttons);
    }
    function showDetail(row) {
      if (!selected) backScroll = $('#body').scrollTop;
      resetDetail();
      selected = row;
      detail.hidden = false;
      $('#pm-name').textContent = row.name;
      $('#pm-site').hidden = true;
      $('#pm-deep').hidden = true;
      status.textContent = 'Анги бэлдэж байна…';
      $('#body').scrollTop = 0;
    }
    // Try an exact match in Playmax's search suggestions before walking any pages.
    async function quickFind(row,check) {
      const input = document.querySelector('input[placeholder^="Хайх"],input[type="search"]');
      if (!input || input.disabled || input.value || row.unknown) return null;
      const set = value=>{
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype,'value').set.call(input,value);
        input.dispatchEvent(new Event('input',{bubbles:true}));
      };
      releaseSearch = () => {
        releaseSearch = null;
        if (input.isConnected && input.value === row.name) set('');
      };
      set(row.name);
      for (let i=0;i<12;i++) {
        await pause(150);
        check();
        const results = document.querySelectorAll('[class*="search" i] :is(a, .media-item, .video-card, [role="option"], li)');
        for (const el of results) {
          if (!el.getClientRects().length || el.closest('.info-container')) continue;
          const title = el.querySelector('h2,h3,h4,.title')?.textContent || el.textContent;
          if (row.key === 't:' + titleKey(title) || (row.cover && poster(el.querySelector('img')) === row.cover)) return el;
        }
      }
      releaseSearch();
      return null;
    }
    async function openSeries(row,node,check,requested) {
      check();
      status.textContent = 'Ангийн мэдээлэл авч байна…';
      const prior = mediaId();
      const already = validId(row.media) && prior === String(row.media) && available().length;
      const stale = already ? null : available()[0]?.node;
      if (!already) {
        if (node?.isConnected) node.click();
        else if (validId(row.media)) location.hash = all + '?media=' + row.media;
        else throw Error('Цувралын холбоос олдсонгүй.');
      }
      releaseSearch?.();
      const desired = requested || row.lastNumber || row.episode;
      let entries = [], previousCount = 0;
      for (let i=0;i<45;i++) {
        await pause(150);
        check();
        const id = mediaId();
        if (validId(id) && (id !== prior || already || id === String(row.media))) {
          if (node && !entries.length && !row.media) update(row.key,{media:id});
          if (String(row.media) !== id) throw Error('Өөр цуврал нээгдлээ. Дахин сонгоно уу.');
          $('#pm-site').hidden = false;
          entries = available();
          if (stale && entries[0]?.node === stale) entries = [];
        }
        const data = cached(row);
        if (requested !== 'list' && playRecords(row,data,desired)) return;
        if (entries.length && entries.length === previousCount) break;
        previousCount = entries.length;
      }
      if (!entries.length && !cached(row).size) {
        $('#pm-deep').hidden = false;
        throw Error('Ангийн жагсаалт олдсонгүй. Playmax дээр нээх эсвэл каталогоос хайна уу.');
      }
      if (entries.length) update(row.key,{available:entries.length});
      flush();
      choices(row,entries);
      if (requested === 'list') {
        status.textContent = 'Үзэх ангиа сонгоно уу.';
        return;
      }
      const target = entries.find(e=>numberKey(e.number)===numberKey(desired)) ||
        (!requested && (entries.find(e=>Number(e.number)===1) || entries[0]));
      if (!target?.node.isConnected) throw Error('Сонгосон анги харагдахгүй байна. Өөр анги сонгоно уу.');
      status.textContent = 'Анги ' + target.number + ' · Тоглуулж байна…';
      const before = new Set([...document.querySelectorAll('video')].filter(v=>!v.paused));
      target.node.click();
      update(row.key,{lastNumber:target.number});
      flush();
      for (let i=0;i<35;i++) {
        await pause(150);
        check();
        if (playRecords(row,cached(row),target.number)) return;
        if (i>=12 && [...document.querySelectorAll('video')].some(v=>!before.has(v) && !v.paused)) break;
      }
      // The site may supply only its own player. Do not replay or extract protected streams.
      browse();
    }
    async function run(row = null, requested = '', deep = false, renew = false, targetPath = all, preview = false) {
      if (!owner || owner !== account()) return changeAccount();
      if (row) showDetail(row);
      else resetDetail();
      const job = {owner,cancel:false,filtering:!row && (preview || targetPath !== all)};
      task = job;
      const check = expected => {
        if (task !== job || job.cancel || !isOnline() || account() !== job.owner) throw Error('Синкийг зогсоолоо.');
        if (expected && expected !== route()) throw Error('Хуудас солигдсон тул синкийг зогсоолоо.');
      };
      async function waitFor(test, expected) {
        for (let i = 0; i < 60; i++) {
          await pause(200);
          check(expected);
          if (test()) return;
        }
        throw Error('Жагсаалт ачаалагдсангүй. Нэвтрэлт, холболтоо шалгаад дахин оролдоно уу.');
      }
      const visit = async (path, ready) => {
        check();
        if (route() !== path || location.hash.includes('?')) {
          location.hash = path;
          await pause(550);
        }
        await waitFor(ready,path);
        collect();
      };
      sync.innerHTML = icon('stop')+'Зогсоох';
      sync.classList.add('busy');
      info.textContent = row ? '' : 'Playmax ачаалж байна…';
      draw();
      try {
        if (row) {
          const preferred = requested || row.lastNumber || row.episode;
          const saved = local(row);
          const fresh = cached(row);
          const count = Number(row.count?.match(/\d+/)?.[0] || row.available || 0);
          if (requested === 'list' && (fresh.size || saved.size)) {
            choices(row,[...saved.values()]);
            status.textContent = 'Үзэх ангиа сонгоно уу.';
            if (count && episodes.childElementCount >= count) return;
          }
          if (!renew && requested !== 'list' && (playRecords(row,fresh,preferred) || playRecords(row,saved,preferred,true))) return;
          const node = find(row);
          if (row.unknown && node) { browse(); node.click(); return; }
          if (node || (!deep && validId(row.media))) return await openSeries(row,node,check,requested);
          if (!deep && !row.unknown) {
            const found = await quickFind(row,check);
            check();
            if (found || validId(row.media)) return await openSeries(row,found,check,requested);
            status.textContent = 'Цувралыг каталогоос хайж байна…';
          }
        }
        if ((!row && targetPath === all && !preview) || row?.unknown) {
          if (route() !== all || !items().length || row?.unknown || ![...auto.values()].some(r=>r.seen)) {
            await visit(anime,()=>document.querySelector('.carousel-container .video-card img[data-src]'));
            await pause(550);
            check(anime);
            collect();
          }
          if (row?.unknown) {
            const node = find(row);
            if (!node) throw Error('Энэ анги «Үргэлжлүүлэх» хэсэгт олдсонгүй.');
            browse(); node.click(); return;
          }
        }
        // Two category pages can reuse the same grid. Wait for it to unmount before attributing new tags.
        if (route() !== targetPath && items().length) {
          await visit(anime,()=>!items().length && document.querySelector('.carousel-container'));
        }
        await visit(targetPath,()=>items().length > 0);
        if (preview) {
          info.textContent = more() ? 'Эхний хэсэг ачааллаа. Бусад анимэг нэмэх бол синк хийнэ үү.' : '';
          return;
        }
        for (let page = 0; page < 250; page++) {
          check(targetPath);
          const n = items().length;
          const match = find(row);
          if (match) return await openSeries(row,match,check,requested);
          (row ? status : info).textContent = (row ? 'Цуврал хайж байна… ' : 'Каталог уншиж байна… ') + n;
          await pause(row ? 850 : 1250);
          check(targetPath);
          if (!more()) {
            await pause(1400);
            check(targetPath);
            if (!more()) {
              collect();
              (row ? status : info).textContent = row ? 'Цуврал жагсаалтад олдсонгүй.' :
                'Жагсаалтын төгсгөлд хүрлээ. ' + n + ' карт шалгав.';
              return;
            }
          }
          more().click();
          await waitFor(()=>items().length > n,targetPath);
          collect(items().slice(n));
        }
        info.textContent = 'Энэ удаагийн хязгаарт хүрлээ. Үргэлжлүүлж болно.';
      } catch (error) {
        if (task === job && (!job.cancel || !row)) (selected ? status : info).textContent = error.message || 'Синк тасарлаа.';
      } finally {
        if (task === job) {
          releaseSearch?.();
          task = null;
          sync.classList.remove('busy');
          sync.innerHTML = icon('sync')+'Бүгдийг синк хийх';
          if (isOnline()) draw();
        }
      }
    }
    function show(enabled) {
      resetDetail();
      if (!task) info.textContent = '';
      sidebar.classList.toggle('online',enabled);
      panel.hidden = !enabled;
      changeShelf();
      $('#pm-tab').setAttribute('aria-pressed',String(enabled));
      $('#local-tab').setAttribute('aria-pressed',String(!enabled));
      $('#body').scrollTop = 0;
      if (enabled) {
        changeAccount();
        collect();
        draw();
      }
    }
    $('#pm-close').onclick = leaveDetail;
    $('#pm-site').onclick = browse;
    $('#pm-deep').onclick = ()=>{ if (selected) run(selected,'',true); };
    $('#libraries').hidden = false;
    $('#pm-tab').onclick = () => show(true);
    $('#local-tab').onclick = () => { show(false); refresh(); };
    sync.innerHTML = icon('sync')+'Бүгдийг синк хийх';
    sync.onclick = () => {
      if (task) {
        task.cancel = true;
        if (selected) leaveDetail();
        else info.textContent = 'Зогсоож байна…';
      } else run(null,'',false,false,genrePath() || all);
    };
    for (const tab of root.querySelectorAll('#pm-tabs button')) tab.onclick = () => {
      if (selected) leaveDetail();
      group = tab.dataset.group;
      limit = 36;
      $('#body').scrollTop = 0;
      if (task?.filtering) task.cancel = true;
      const path = genrePath() || (group === 'latest' ? all : '');
      if (path && (group === 'latest' || group === 'all') && owner && (!task || task.cancel)) run(null,'',false,false,path,true);
      else draw();
    };
    search.oninput = () => { if (selected) leaveDetail(); limit = 36; $('#body').scrollTop = 0; draw(); };
    search.onkeydown = e => {
      if (e.key === 'Escape' && search.value) { e.preventDefault(); search.value = ''; search.oninput(); }
      if (e.key === 'Enter' && !e.isComposing && grid.childElementCount === 1) grid.querySelector('button')?.click();
    };
    $('#pm-more').onclick = () => { limit += 36; draw(); };
    function schedule() {
      if (debounce) return;
      debounce = setTimeout(()=>{
        debounce = null;
        changeAccount();
        if (!task) collect();
      },550);
    }
    document.addEventListener('click',e=>{
      if (!owner || account() !== owner || !(e.target instanceof Element)) return;
      const el = e.target.closest('.media-grid .media-item,.carousel-container .video-card');
      if (!el || !(route() === anime || route().startsWith('#/media/1/'))) return;
      const card = readCard(el);
      if (card && !task) lastPick = {key:card.key,time:Date.now(),previous:mediaId()};
    },true);
    const observer = new MutationObserver(changes=>{
      if (changes.some(c=>c.target instanceof Element && (
        c.target.closest('.media-grid,.video-card,.auth-info,.info-container,.carousel-container') ||
        [...c.addedNodes,...c.removedNodes].some(n=>n instanceof Element &&
          (n.matches('.media-grid,.auth-info,.info-container,.carousel-container') ||
           n.querySelector('.media-grid,.auth-info,.info-container,.carousel-container')))))) schedule();
    });
    observer.observe(document,{subtree:true,childList:true,attributes:true,attributeFilter:['data-src','src']});
    window.addEventListener('hashchange',schedule);
    window.addEventListener('storage',e=>{
      if (e.key === storeKey || e.key === null) {
        owner = '';
        changeAccount();
      }
    });
    schedule();
    return {show, prepare:changeAccount, art:(name,tile)=>displayArt(auto.get('t:'+titleKey(name)),tile),
      genres:name=>auto.get('t:'+titleKey(name))?.genres,
      recover, stop:()=>{ retrySaved = null; resetDetail(); }, back:()=>{ if (!selected) return false; leaveDetail(); return true; }};
  }
  // The desktop layout reuses the real filters and searches. There is one
  // state per library, including when the window crosses the compact breakpoint.
  const desktop = matchMedia('(min-width: 900px)');
  const rail = $('#rail');
  const shelfTabs = $('#shelf .tabs');
  const shelfSearch = $('#shelf .search');
  const pmSearch = $('#pm .search');
  const glyphs = {
    menu:'M3 5h18v14H3zM9 5v14',
    home:'M3 10 12 3l9 7v10H3zM9 20v-7h6v7',
    library:'M4 4v16M9 4v16M14 4l5 16',
    all:'M3 3h7v7H3zM14 3h7v7h-7zM3 14h7v7H3zM14 14h7v7h-7z',
    seen:'M3 11a9 9 0 1 1 2 7M3 5v6h6M12 7v5l3 2',
    latest:'M12 3v18M3 12h18M5.6 5.6l12.8 12.8m0-12.8L5.6 18.4',
    like:'M12 21 3.8 13A5.6 5.6 0 0 1 12 5.4 5.6 5.6 0 0 1 20.2 13Z',
    save:'M6 3h12v18l-6-4-6 4z',
    list:'M4 6h.1M8 6h12M4 12h.1M8 12h12M4 18h.1M8 18h12',
    play:'M7 4v16l13-8Z',
    sound:'M3 9h4l5-5v16l-5-5H3zM16 8q4 4 0 8m3-11q7 7 0 14',
    mute:'M3 9h4l5-5v16l-5-5H3zM16 9l6 6m0-6-6 6',
    sync:'M3 11a9 9 0 0 1 16-5l2 3m0-6v6h-6M21 13a9 9 0 0 1-16 5l-2-3m0 6v-6h6',
    stop:'M5 5h14v14H5z'
  };
  const icon = id => '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="'+glyphs[id]+'"/></svg>';
  function decorate(control,id) {
    const label = control.textContent.trim();
    control.title = label;
    control.setAttribute('aria-label',label);
    control.innerHTML = icon(id)+'<span></span>';
    control.lastChild.textContent = label;
  }
  decorate($('#pm-tab'),'home');
  decorate($('#local-tab'),'library');
  for (const tab of root.querySelectorAll('#pm-tabs button')) decorate(tab,tab.dataset.group);
  for (const [id,symbol] of [['all','all'],['recent','seen'],['favorites','like']]) decorate($('#'+id),symbol);
  $('#fold').innerHTML = icon('menu');
  const compact = () => sidebar.classList.contains('compact');
  function railState(value) {
    sidebar.classList.toggle('compact',value);
    const label = value ? 'Цэс дэлгэх' : 'Цэс эвхэх';
    $('#fold').title = label;
    $('#fold').setAttribute('aria-label',label);
    $('#fold').setAttribute('aria-expanded',String(!value));
  }
  railState(setting('easymax_compact')==='1');
  $('#fold').onclick = ()=>{
    railState(!compact());
    remember('easymax_compact',compact()?'1':'0');
  };
  function arrange() {
    const wide = desktop.matches && onHome();
    if (!wide && !keyHelp.hidden) keys.click();
    const top = $('#top-search');
    const libraries = $('#libraries');
    const move = (el,parent) => { if (el.parentElement !== parent) parent.append(el); };
    move(libraries,wide ? rail : $('#mobile-nav'));
    move($('#pm-tabs'),wide ? $('#filters') : $('.pm-tools'));
    move(shelfTabs,wide ? $('#filters') : $('#shelf .tools'));
    move(pmSearch,onHome() ? top : $('.pm-tools'));
    move(shelfSearch,onHome() ? top : $('#shelf .tools'));
    if (!onHome()) {
      const tools = $('#shelf .tools');
      if (tools.firstElementChild !== shelfTabs) tools.prepend(shelfTabs);
    }
    if (wide && rail.firstElementChild !== libraries) rail.prepend(libraries);
    if (!wide && onHome() && $('#shelf .tools').firstElementChild !== shelfTabs) $('#shelf .tools').prepend(shelfTabs);
    $('#rail-label').textContent = 'Ангилал';
    if (wide) {
      $('#filters').prepend($('#rail-label'));
    }
  }
  desktop.addEventListener('change',arrange);
  $('#shelf .tools').classList.add('shelf-tools');
  shelfTabs.id = 'local-tabs';
  shelfSearch.id = 'local-search';
  pmSearch.id = 'online-search';
  for (const el of [shelfSearch,pmSearch]) el.querySelector('kbd').textContent = 'Ctrl + K';
  const mini = $('#mini');
  $('#mini-play').innerHTML = icon('play');
  $('#mini-list').innerHTML = icon('list');
  $('#mini-star').innerHTML = icon('like');
  for (const dir of ['prev','next']) $('#mini-'+dir).append($('#'+dir+' svg').cloneNode(true));
  function showVolume() {
    const off = video.muted || video.volume === 0;
    $('#mini-mute').innerHTML = icon(off?'mute':'sound');
    $('#mini-mute').setAttribute('aria-pressed',String(off));
    $('#volume').value = off ? 0 : Math.round(video.volume*100);
  }
  $('#mini-mute').onclick = ()=>{
    if (!video.volume) { video.volume = .6; video.muted = false; }
    else video.muted = !video.muted;
  };
  $('#volume').oninput = e=>{
    video.volume = Number(e.target.value)/100;
    video.muted = !video.volume;
  };
  video.addEventListener('volumechange',showVolume);
  showVolume();
  function miniAction(key) {
    if (!key || !library[key]) return;
    pm?.show(false);
    select(key);
  }
  $('#mini-play').onclick = $('#mini-title').onclick = ()=>miniAction(featured);
  $('#mini-list').onclick = ()=>{
    pm?.show(false);
    toggleImport(false);
    $('#episodes').click();
  };
  $('#mini-star').onclick = ()=>{
    if (!library[featured]) return;
    toggleFavorite(library[featured].anime);
    miniStar();
  };
  function miniStar() {
    const marked = favorites.has(library[featured]?.anime);
    $('#mini-star').setAttribute('aria-pressed',String(marked));
  }
  function refreshMini(key,ep,info) {
    mini.hidden = !ep;
    if (!ep) return;
    miniStar();
    const rows = catalog.find(group=>group.name===ep.anime)?.rows || [];
    const index = rows.findIndex(row=>row.key===key);
    for (const dir of ['prev','next']) {
      const target = rows[index+(dir==='next'?1:-1)];
      const control = $('#mini-'+dir);
      control.disabled = !target;
      control.onclick = ()=>miniAction(target?.key);
      control.title = target?.ep.title || control.getAttribute('aria-label');
    }
    $('#mini-title strong').textContent = ep.anime;
    $('#mini-title small').textContent = ep.title;
    $('#mini-art').replaceChildren(cover(ep.anime));
    $('#mini-time').textContent = clock(info?.time || 0);
    $('#mini-end').textContent = info?.duration ? clock(info.duration) : '–:––';
    $('#mini-line i').style.width = percent(info)+'%';
    $('#mini-play').title = info?.time ? 'Үргэлжлүүлэх' : 'Тоглуулах';
  }
  const keys = $('#keys');
  const keyHelp = $('#key-help');
  keys.onclick = ()=>{
    keyHelp.hidden = !keyHelp.hidden;
    keys.setAttribute('aria-expanded',String(!keyHelp.hidden));
    if (!keyHelp.hidden) {
      animate(keyHelp,[{opacity:.5,transform:'translateX(-8px)'},{opacity:1,transform:'none'}],160);
      $('#keys-close').focus({preventScroll:true});
    }
  };
  $('#keys-close').onclick = ()=>{ keys.click(); keys.focus({preventScroll:true}); };
  sidebar.addEventListener('pointerdown',e=>{
    if (!keyHelp.hidden && !keyHelp.contains(e.target) && !keys.contains(e.target)) keys.click();
  });
  sidebar.addEventListener('focusin',e=>{
    if (!keyHelp.hidden && !keyHelp.contains(e.target) && !keys.contains(e.target)) keys.click();
  });
  function changeShelf() {
    arrange();
    const area = $('#body');
    area.getAnimations().forEach(a=>a.cancel());
    animate(area,[{opacity:.6,transform:'translateX(12px)'},{opacity:1,transform:'none'}],200);
  }

  const pm = playmax ? setupPlaymax() : null;
  if (document.documentElement) mount();
  else document.addEventListener('DOMContentLoaded', mount, { once: true });
  // Original artwork is embedded so the library loads without an image service.
  function artwork() {
    return 'data:image/webp;base64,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';
  }
})();
