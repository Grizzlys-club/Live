// Holt die News von grizzlys.club und speichert sie als data/news.json.
// Bei einem Fehler bleibt die alte Datei unverändert.
import { writeFile, mkdir } from 'node:fs/promises';
const URL_ = 'https://www.grizzlys.club/news/';
const strip = s => s.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, ' ').replace(/<[^>]+>/g, ' ')
  .replace(/&nbsp;/g, ' ').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#39;|&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>')
  .replace(/\s+/g, ' ').trim();
try {
  const r = await fetch(URL_, { headers: { 'user-agent': 'Grizzlys-Live (+https://grizzlys-club.github.io/Live/)' } });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const html = await r.text();
  let blocks = html.match(/<article[\s\S]*?<\/article>/gi) || [];
  if (blocks.length < 2) {
    // Fallback: an den Bild-IDs aufteilen
    const ids = [...html.matchAll(/news-bilder\/(\d{8,})\.jpg/g)];
    blocks = [];
    for (let i = 0; i < ids.length; i++) {
      const start = Math.max(0, ids[i].index - 1500), end = i + 1 < ids.length ? ids[i + 1].index : ids[i].index + 3000;
      blocks.push(html.slice(start, end));
    }
  }
  const year = new Date().getFullYear(), seen = new Set(), news = [];
  for (const b of blocks) {
    const img = (b.match(/news-bilder\/(\d{8,})\.jpg/) || [])[1];
    if (!img) continue;
    const anchor = (b.match(/id="b-(\d+)"/) || [])[1] || img;
    if (seen.has(anchor)) continue; seen.add(anchor);
    const text = strip(b);
    const dm = text.match(/(\d{1,2})\.(\d{1,2})\.(\d{4})?/);
    let date = null;
    if (dm) { let y = dm[3] ? +dm[3] : year; const d = new Date(Date.UTC(y, +dm[2] - 1, +dm[1])); if (d > new Date(Date.now() + 864e5 * 2)) d.setUTCFullYear(y - 1); date = d.toISOString().slice(0, 10); }
    const body = text.replace(/^\s*\d{1,2}\.\d{1,2}\.(\d{4})?\s*/, '').replace(/^\d+\s+Bilder?\s+/i, '').replace(/\s*\d{1,2}\.\d{1,2}\.(\d{4})?\s*$/, '').replace(/^\s*\d{1,2}\.\d{1,2}\.\s*/, '').slice(0, 400);
    if (body.length < 8) continue;
    const title = body.split(/(?<=[.!?])\s/u)[0].replace(/\s*\d{1,2}\.\d{1,2}\.(\d{4})?\s*$/, '').replace(/^"|"$/g, '').slice(0, 90);
    const imgs = [...new Set([...b.matchAll(/news-bilder\/(\d{8,})\.jpg/g)].map(m => m[1]))].slice(0, 6);
    const igm = b.match(/https:\/\/(?:www\.)?instagram\.com\/(p|reel|tv)\/[\w-]+\/?/);
    news.push({ date, title, text: body, img, imgs, link: URL_ + '#b-' + anchor, ig: igm ? igm[0] : null, reel: !!(igm && igm[1] != 'p') });
  }
  if (news.length < 3) throw new Error('Zu wenige Beiträge erkannt (' + news.length + ')');
  await mkdir('data', { recursive: true });
  await writeFile('data/news.json', JSON.stringify({ updated: new Date().toISOString(), news: news.slice(0, 40) }));
  console.log('News:', news.length);
} catch (e) {
  console.log('News nicht aktualisiert:', e.message);
}
