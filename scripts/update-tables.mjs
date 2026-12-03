// Holt die Tabellen der Herren und der U18 von grizzlys.club (Quelle dort: swiss unihockey),
// dazu alle Vereinslogos und die Sponsorenlogos. Speichert data/tables.json, data/logos.json,
// logos/club/*.webp und sponsors/*.png. Bei einem Fehler bleiben die alten Dateien unverändert.
import { writeFile, mkdir, readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';

const BASE = 'https://www.grizzlys.club';
const UA = { 'user-agent': 'Grizzlys-Live (+https://grizzlys-club.github.io/Live/)' };
const TEAMS = { herren: '/teams/herren/', u18: '/teams/u18/' };
const SPONS = [['gga', /gga/i], ['fuhr', /partner|fuhr|bau-oek/i], ['bk', /bk_natur|kuster/i], ['zkb', /zkb/i], ['mobiliar', /mobiliar/i], ['boesch', /boesch|bösch/i]];

const txt = s => s.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"')
  .replace(/&#39;|&apos;/g, "'").replace(/&#x27;/g, "'").replace(/\s+/g, ' ').trim();
const abs = u => new URL(u.replace(/&amp;/g, '&'), BASE).href;
const get = async p => { const r = await fetch(abs(p), { headers: UA }); if (!r.ok) throw new Error(p + ' HTTP ' + r.status); return r.text(); };
async function save(url, file) {
  if (existsSync(file)) return true;
  try { const r = await fetch(url, { headers: UA }); if (!r.ok) return false; await writeFile(file, Buffer.from(await r.arrayBuffer())); return true; }
  catch (e) { return false; }
}

await mkdir('data', { recursive: true });
await mkdir('logos/club', { recursive: true });
await mkdir('sponsors', { recursive: true });

let old = {};
try { old = JSON.parse(await readFile('data/tables.json', 'utf8')); } catch (e) {}
const logos = {};
try { Object.assign(logos, JSON.parse(await readFile('data/logos.json', 'utf8'))); } catch (e) {}
const out = { updated: new Date().toISOString(), source: 'grizzlys.club / swiss unihockey', tables: { ...(old.tables || {}) }, games: { ...(old.games || {}) } };

for (const [key, path] of Object.entries(TEAMS)) {
  try {
    const html = await get(path);
    const tables = html.match(/<table[\s\S]*?<\/table>/gi) || [];
    let best = null;
    for (const t of tables) {
      const rows = [];
      for (const tr of t.match(/<tr[\s\S]*?<\/tr>/gi) || []) {
        const tds = tr.match(/<td[\s\S]*?<\/td>/gi);
        if (!tds || tds.length < 6) continue;
        const cells = tds.map(txt);
        const img = (tr.match(/<img[^>]+src="([^"]+)"/i) || [])[1];
        const teamIdx = cells.findIndex((c, i) => i > 0 && /[A-Za-zÄÖÜäöü]{3}/.test(c));
        if (teamIdx < 0) continue;
        const nums = cells.slice(teamIdx + 1);
        const tore = nums.find(c => /^\d+\s*:\s*\d+$/.test(c)) || '';
        const n = nums.filter(c => /^[+-]?\d+$/.test(c)).map(Number);
        rows.push({ platz: parseInt(cells[0]) || rows.length + 1, team: cells[teamIdx], sp: n[0] ?? 0, s: n[1] ?? 0, u: n[2] ?? 0, n: n[3] ?? 0, tore, td: n[4] ?? 0, pt: n[n.length - 1] ?? 0, logo: img ? abs(img) : null, me: /grizzlys|greifensee/i.test(cells[teamIdx]) });
      }
      if (rows.length >= 4 && (!best || rows.length > best.length)) best = rows;
    }
    if (!best) throw new Error('keine Tabelle gefunden');
    const plain = txt(html);
    const name = (plain.match(/Tabelle\s+([^|]{5,80}?\d{4}\/\d{2})/) || plain.match(/(Herren GF[^.]{0,40}Gruppe \d+|Junioren U18[^.]{0,30}Gruppe \d+)/) || [])[1] || (key == 'herren' ? 'Herren 4. Liga Gruppe 5' : 'Junioren U18 C Gruppe 5');
    const stand = (plain.match(/Stand[:\s]+([\d.]+(?:,\s*[\d:]+\s*Uhr)?)/) || [])[1] || null;
    for (const r of best) {
      if (!r.logo) continue;
      const file = 'logos/club/' + r.logo.split('/').pop().replace(/[^a-z0-9._-]/gi, '');
      if (await save(r.logo, file)) { logos[r.team] = file; r.logo = file; } else r.logo = null;
    }
    out.tables[key] = { name: name.trim(), stand, rows: best };
    // Alle Spiele (kommende und Resultate) dieses Teams
    const games = [];
    for (const li of html.match(/<li class="spiel[^"]*">[\s\S]*?<\/li>/gi) || []) {
      const date = (li.match(/<time datetime="(\d{4}-\d{2}-\d{2})"/) || [])[1]; if (!date) continue;
      const time = (li.match(/<small>[^<]*?(\d{1,2}:\d{2})<\/small>/) || [])[1] || '';
      const nm = (li.match(/<span class="spiel__namen">([\s\S]*?)<\/span>\s*<\/summary>/) || li.match(/<span class="spiel__namen">([\s\S]*?)<\/summary>/) || [])[1] || '';
      const parts = nm.split(/<span class="nur-sr">[^<]*<\/span>/).map(txt).filter(Boolean);
      const sumHtml = ((li.match(/<summary>([\s\S]*?)<\/summary>/) || [])[1] || '').replace(/<small>[\s\S]*?<\/small>/g, ' ').replace(/<time[\s\S]*?<\/time>/g, ' ');
      const sm = txt(sumHtml).match(/(?:^|\s)(\d{1,2})\s*:\s*(\d{1,2})(?=\s|$)/);
      const comp = txt((li.match(/<strong>Wettbewerb:<\/strong>([^<]*)/) || [])[1] || '');
      const ort = txt((li.match(/<strong>Ort:<\/strong>([^<]*)/) || [])[1] || '');
      const gid = (li.match(/game_id=(\d+)/) || [])[1] || null;
      if (parts.length < 2) continue;
      // Resultat steht direkt hinter dem Gastnamen («Grizzlys Herren 5 2»)
      let rs = null;const last = parts[parts.length - 1].match(/^(.*?)\s+(\d{1,2})\s*[:\-–]?\s*(\d{1,2})$/);
      if (last) { parts[parts.length - 1] = last[1].trim(); rs = [+last[2], +last[3]]; }
      games.push({ d: date + (time ? 'T' + time.padStart(5, '0') : 'T12:00'), h: parts[0], a: parts[parts.length - 1], lg: comp, v: ort, id: gid, th: rs ? rs[0] : sm ? +sm[1] : null, ta: rs ? rs[1] : sm ? +sm[2] : null });
    }
    out.games = out.games || {}; if (games.length) out.games[key] = games;
    console.log(key, games.length, 'Spiele');
    console.log(key, best.length, 'Zeilen');
  } catch (e) { console.log(key, 'Fehler:', e.message); }
}

// Alle Vereinslogos und Sponsorenlogos auf der Startseite und im Spielplan
for (const p of ['/', '/spielplan/']) {
  try {
    const html = await get(p);
    for (const m of html.matchAll(/<img[^>]+>/gi)) {
      const tag = m[0], src = (tag.match(/src="([^"]+)"/i) || [])[1]; if (!src) continue;
      const alt = txt((tag.match(/alt="([^"]*)"/i) || [])[1] || '');
      if (/vereinslogos\//.test(src)) {
        const file = 'logos/club/' + src.split('/').pop().split('?')[0].replace(/[^a-z0-9._-]/gi, '');
        if (await save(abs(src), file)) { const slug = file.split('/').pop().replace(/\.\w+$/, ''); logos['#' + slug] = file; if (alt && !/logo/i.test(alt)) logos[alt] = file; }
      } else if (p == '/') {
        const hit = SPONS.find(([, re]) => re.test(src) || re.test(alt));
        if (hit && /_astro\//.test(src) && !/grizzlys-logo/.test(src)) {
          const ext = (src.split('?')[0].match(/\.(png|webp|jpg|jpeg|svg)$/i) || [, 'png'])[1].toLowerCase();
          const file = 'sponsors/' + hit[0] + '.' + ext;
          if (await save(abs(src), file)) logos['$' + hit[0]] = file;
        }
      }
    }
  } catch (e) { console.log(p, 'Fehler:', e.message); }
}

await writeFile('data/tables.json', JSON.stringify(out));
await writeFile('data/logos.json', JSON.stringify(logos));
console.log('Logos:', Object.keys(logos).length);
