// Erstellt Kalender (.ics) für alle Grizzlys-Teams: Nachwuchs aus data/besj.json, Herren und U18 aus data/games.json.
import { readFile, writeFile, mkdir } from 'node:fs/promises';
const load = async f => { try { return JSON.parse(await readFile(f, 'utf8')); } catch { return null; } };
const besj = await load('data/besj.json'), fixed = await load('data/games.json');
const isG = n => /^(Grizzlys|Unihockey am Greifensee)/.test(n || '');
const gName = n => String(n).replace(/^Unihockey am Greifensee/, 'Grizzlys');
const slug = s => gName(s).toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
const esc = s => String(s || '').replace(/\\/g, '\\\\').replace(/[,;]/g, m => '\\' + m).replace(/\n/g, '\\n');
const pad = n => String(n).padStart(2, '0');
const local = t => { const [d, h] = String(t).replace('T', ' ').split(' '); const [Y, M, D] = d.split('-'); const [hh, mm] = (h || '00:00').split(':'); return `${Y}${M}${D}T${pad(hh)}${pad(mm)}00`; };
const add = (t, min) => { const d = new Date(String(t).replace(' ', 'T') + 'Z'); d.setUTCMinutes(d.getUTCMinutes() + min); return d.toISOString().slice(0, 16).replace('T', ' '); };
const VEN = { '2026-09-12': 'Sportanlage Hüssenbüel, Hinwil', '2026-10-31': 'Kuspo Gries, Volketswil', '2026-11-14': 'Sporthalle Mettlen, Pfäffikon ZH', '2026-12-05': 'Sporthalle Mettlen, Pfäffikon ZH', '2027-01-16': 'Mehrzweckhalle Dorf, Bäretswil', '2027-01-30': 'Sportanlage Hüssenbüel, Hinwil', '2027-03-20': 'Mehrzweckhalle Dorf, Bäretswil' };
const teams = new Map();
const push = (team, ev) => { if (!teams.has(team)) teams.set(team, []); teams.get(team).push(ev); };
for (const c of (besj && besj.comps) || []) for (const g of c.games) {
  const ev = { id: 'besj-' + c.id + '-' + g.t + '-' + g.platz, start: g.t, dur: 16, title: `${gName(g.home)} – ${gName(g.away)}`, loc: VEN[String(g.t).slice(0, 10)] || '', desc: `BESJ-Liga ${c.name}${g.platz ? ', Platz ' + g.platz : ''}${g.th != null ? `\nResultat: ${g.th}:${g.tg}` : ''}` };
  if (isG(g.home)) push(gName(g.home), ev);
  if (isG(g.away)) push(gName(g.away), ev);
}
for (const g of (fixed && fixed.games) || []) {
  const team = isG(g.h) ? g.h : g.a;
  push(team, { id: 'su-' + g.id, start: g.d.replace('T', ' '), dur: 90, title: `${g.h} – ${g.a}`, loc: g.v, desc: g.lg + (g.stream ? '\nLivestream auf grizzlys-club.github.io/Live' : '') });
}
const cal = (name, evs) => ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Grizzlys Live//DE', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH',
  'X-WR-CALNAME:' + esc(name), 'X-WR-TIMEZONE:Europe/Zurich', 'REFRESH-INTERVAL;VALUE=DURATION:PT6H', 'X-PUBLISHED-TTL:PT6H',
  ...evs.sort((a, b) => a.start.localeCompare(b.start)).flatMap(e => ['BEGIN:VEVENT', 'UID:' + e.id.replace(/[^\w.-]/g, '') + '@grizzlys-live',
    'DTSTAMP:' + new Date().toISOString().replace(/[-:]/g, '').slice(0, 15) + 'Z', 'DTSTART;TZID=Europe/Zurich:' + local(e.start), 'DTEND;TZID=Europe/Zurich:' + local(add(e.start, e.dur)),
    'SUMMARY:' + esc(e.title), 'LOCATION:' + esc(e.loc), 'DESCRIPTION:' + esc(e.desc), 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
await mkdir('calendar', { recursive: true });
const index = [];
const all = [];
for (const [team, evs] of [...teams].sort()) {
  const f = slug(team) + '.ics';
  await writeFile('calendar/' + f, cal(team, evs));
  index.push({ team, file: f, n: evs.length }); all.push(...evs);
}
const uniq = [...new Map(all.map(e => [e.id, e])).values()];
await writeFile('calendar/grizzlys-alle.ics', cal('Grizzlys – alle Spiele', uniq));
await writeFile('data/calendars.json', JSON.stringify({ updated: new Date().toISOString(), all: { file: 'grizzlys-alle.ics', n: uniq.length }, teams: index }));
console.log('Kalender:', index.length + 1);
