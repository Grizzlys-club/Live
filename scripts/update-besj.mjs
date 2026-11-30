// Holt Spielplan, Resultate und Tabellen der BESJ-Liga Zone Zürich
// und speichert sie als data/besj.json (läuft automatisch per GitHub Action).
import { writeFile, mkdir, access } from 'node:fs/promises';

const BASE = 'https://besjliga.ch';
const UA = { 'user-agent': 'Grizzlys-Live (+https://grizzlys-club.github.io/live/)' };
const now = new Date();
const y = now.getUTCFullYear();
const SEASON = process.env.SEASON || (now.getUTCMonth() >= 7 ? `${y}-${y + 1}` : `${y - 1}-${y}`);

async function json(path) {
  const r = await fetch(BASE + path, { headers: UA });
  if (!r.ok) throw new Error(`${path} -> ${r.status}`);
  return r.json();
}

const logos = new Map();
async function logo(path) {
  if (!path) return null;
  if (logos.has(path)) return logos.get(path);
  const file = 'logos/' + path.split('/').pop();
  let out = BASE + path;
  try {
    try { await access(file); out = file; } catch {
      const r = await fetch(BASE + path, { headers: UA });
      if (r.ok) { await writeFile(file, Buffer.from(await r.arrayBuffer())); out = file; }
    }
  } catch { /* Remote-Logo als Fallback */ }
  logos.set(path, out);
  return out;
}

await mkdir('data', { recursive: true });
await mkdir('logos', { recursive: true });

const ov = await json(`/api/oeffentlich/v1/saisons/${SEASON}/uebersicht`);
const comps = [];
for (const st of ov.stufen || []) {
  const tables = {};
  for (const r of [...(st.ranglisten || []), ...(st.abgeloeste || [])]) {
    if (!r || !r.wettbewerb) continue;
    tables[r.wettbewerb.id] = {
      note: r.fussnote || null,
      rows: await Promise.all((r.zeilen || []).map(async z => ({
        platz: z.platz, team: z.team, logo: await logo(z.logo), sp: z.spiele, s: z.siege,
        u: z.unentschieden, n: z.niederlagen, tore: z.tore, td: z.tordifferenz, pt: z.punkte,
        mark: z.markierung ? z.markierung.bezeichnung : null
      })))
    };
  }
  for (const w of st.wettbewerbe || []) {
    const sp = await json(`/api/oeffentlich/v1/wettbewerbe/${w.id}/spiele`);
    const all = [...(sp.ergebnisse || []), ...(sp.naechste || [])];
    const games = await Promise.all(all.map(async g => ({
      t: g.anpfiff, status: g.status, runde: g.runde, platz: g.platz, label: g.bezeichnung || null,
      home: g.heim ? g.heim.name : '?', away: g.gast ? g.gast.name : '?',
      hl: await logo(g.heim && g.heim.logo), al: await logo(g.gast && g.gast.logo),
      th: g.resultat ? g.resultat.toreHeim : null, tg: g.resultat ? g.resultat.toreGast : null,
      live: g.ablauf ? g.ablauf.zustand : null
    })));
    games.sort((a, b) => a.t.localeCompare(b.t) || (a.platz || 0) - (b.platz || 0));
    comps.push({ id: w.id, name: w.name.replace(SEASON + ' ', ''), stufe: st.stufe, table: tables[w.id] || null, games });
  }
}

await writeFile('data/besj.json', JSON.stringify({ updated: now.toISOString(), season: SEASON, source: 'besjliga.ch', comps }));
console.log(`BESJ ${SEASON}: ${comps.length} Wettbewerbe, ${comps.reduce((a, c) => a + c.games.length, 0)} Spiele`);
