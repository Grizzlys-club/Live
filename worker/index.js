// Grizzlys Live – Video-Server auf Cloudflare
// Vermittelt Livestreams über Cloudflare Realtime (SFU) und speichert Aufnahmen in R2.
import { sendPush } from './push.js';
const SFU = 'https://rtc.live.cloudflare.com/v1/apps/';
const ALLOWED = [/^https:\/\/grizzlys-club\.github\.io$/, /^https:\/\/([a-z0-9-]+\.)?grizzlys\.club$/, /^http:\/\/(localhost|127\.0\.0\.1)(:\d+)?$/];

function cors(req) {
  const o = req.headers.get('origin') || '';
  return {
    'access-control-allow-origin': ALLOWED.some(r => r.test(o)) ? o : 'https://grizzlys-club.github.io',
    'access-control-allow-headers': 'authorization,content-type,range',
    'access-control-allow-methods': 'GET,POST,PUT,OPTIONS',
    'access-control-expose-headers': 'content-range,content-length,accept-ranges',
    'vary': 'origin'
  };
}
const json = (d, s, h) => new Response(JSON.stringify(d), { status: s || 200, headers: { ...h, 'content-type': 'application/json' } });

async function getUser(req, env) {
  const tok = (req.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  if (!tok) return null;
  const r = await fetch(env.SUPABASE_URL + '/auth/v1/user', { headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + tok } });
  if (!r.ok) return null;
  const u = await r.json();
  return u && u.id ? { ...u, token: tok } : null;
}
async function isAdmin(user, env) {
  const r = await fetch(env.SUPABASE_URL + '/rest/v1/rpc/is_admin', {
    method: 'POST', body: '{}',
    headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token, 'content-type': 'application/json' }
  });
  return r.ok && (await r.json()) === true;
}
async function isMember(user, env) {
  const r = await fetch(env.SUPABASE_URL + '/rest/v1/rpc/is_member', {
    method: 'POST', body: '{}',
    headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token, 'content-type': 'application/json' }
  });
  if (r.status === 404) return true; // Datenbank-Update 8 noch nicht ausgeführt
  return r.ok && (await r.json()) === true;
}
// LiveKit-Zugangsschlüssel (JWT, HS256) – ohne Bibliothek
const b64url = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
async function lkToken(env, identity, name, canPublish) {
  const now = Math.floor(Date.now() / 1000), te = new TextEncoder();
  const head = b64url(te.encode(JSON.stringify({ alg: 'HS256', typ: 'JWT' })));
  const body = b64url(te.encode(JSON.stringify({
    iss: env.LK_API_KEY, sub: identity, name, nbf: now - 10, exp: now + 6 * 3600,
    video: { room: 'grizzlys-live', roomJoin: true, canPublish, canSubscribe: true, canPublishData: !!canPublish }
  })));
  const key = await crypto.subtle.importKey('raw', te.encode(env.LK_API_SECRET), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign('HMAC', key, te.encode(head + '.' + body));
  return head + '.' + body + '.' + b64url(sig);
}
async function sfu(env, path, method, body) {
  const r = await fetch(SFU + env.CF_APP_ID + path, {
    method, headers: { authorization: 'Bearer ' + env.CF_APP_SECRET, 'content-type': 'application/json' },
    body: body ? JSON.stringify(body) : undefined
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
function safeEq(a, b) { let d = a.length ^ b.length; for (let i = 0; i < Math.min(a.length, b.length); i++) d |= a.charCodeAt(i) ^ b.charCodeAt(i); return d === 0; }
const okKey = k => /^[a-z0-9-]{8,80}\.(webm|mp4)$/.test(k);

export default {
  async fetch(req, env) {
    const h = cors(req), url = new URL(req.url), p = url.pathname;
    if (req.method === 'OPTIONS') return new Response(null, { headers: h });
    try {
      if (p === '/' ) return json({ ok: true, service: 'grizzlys-live', r2: !!env.REPLAYS, push: !!env.VAPID_PUBLIC, video: !!env.LK_URL }, 200, h);

      // Aufnahmen abspielen (mit Spulen über Range-Requests)
      if (p.startsWith('/replay/') && (req.method === 'GET' || req.method === 'HEAD')) {
        const key = p.slice(8);
        if (!env.REPLAYS || !okKey(key)) return json({ error: 'not found' }, 404, h);
        const obj = await env.REPLAYS.get(key, { range: req.headers, onlyIf: req.headers });
        if (!obj) return json({ error: 'not found' }, 404, h);
        const hd = new Headers(h); obj.writeHttpMetadata(hd);
        hd.set('etag', obj.httpEtag); hd.set('accept-ranges', 'bytes'); hd.set('cache-control', 'public, max-age=86400');
        if (!('body' in obj)) return new Response(null, { status: 304, headers: hd });
        if (obj.range) {
          const off = obj.range.offset || 0, len = obj.range.length ?? (obj.size - off);
          hd.set('content-range', `bytes ${off}-${off + len - 1}/${obj.size}`); hd.set('content-length', String(len));
          return new Response(obj.body, { status: 206, headers: hd });
        }
        hd.set('content-length', String(obj.size));
        return new Response(obj.body, { headers: hd });
      }

      // Push «Film ist fertig» – nur der Film-Server (weist sich mit dem geheimen Supabase-Schlüssel aus)
      if (p === '/push/film' && req.method === 'POST') {
        const auth = req.headers.get('authorization') || '';
        if (!env.SB_SERVICE || auth.length !== ('Bearer ' + env.SB_SERVICE).length || !safeEq(auth, 'Bearer ' + env.SB_SERVICE)) return json({ error: 'nicht erlaubt' }, 403, h);
        if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return json({ sent: 0, error: 'Push ist nicht eingerichtet' }, 200, h);
        const b = await req.json().catch(() => ({}));
        const sh = { apikey: env.SB_SERVICE };
        if (!env.SB_SERVICE.startsWith('sb_')) sh.authorization = 'Bearer ' + env.SB_SERVICE;
        let r = await fetch(env.SUPABASE_URL + '/rest/v1/push_subs?select=endpoint,p256dh,auth,teams,user_id', { headers: sh });
        if (!r.ok) r = await fetch(env.SUPABASE_URL + '/rest/v1/push_subs?select=endpoint,p256dh,auth,user_id', { headers: sh });
        if (!r.ok) return json({ sent: 0, error: 'Abos nicht lesbar' }, 200, h);
        let subs = await r.json();
        if (b.admins) {
          const ar = await fetch(env.SUPABASE_URL + '/rest/v1/admins?select=user_id', { headers: sh });
          const ad = ar.ok ? (await ar.json()).map(x => x.user_id) : [];
          subs = subs.filter(s => ad.includes(s.user_id));
        }
        const team = String(b.team || '').slice(0, 60);
        subs = subs.filter(s => !team || !Array.isArray(s.teams) || !s.teams.length || s.teams.includes(team));
        const msg = JSON.stringify({ title: String(b.title || '🎬 Highlights sind da!').slice(0, 80), body: String(b.body || '').slice(0, 200), url: String(b.url || '').slice(0, 300), tag: String(b.tag || 'grizzlys-film').slice(0, 60) });
        if (b.dry) return json({ sent: 0, total: subs.length, dry: true }, 200, h);
        let ok = 0;
        await Promise.all(subs.map(async s => { try { const st = await sendPush(s, msg, env); if (st >= 200 && st < 300) ok++; } catch (e) {} }));
        return json({ sent: ok, total: subs.length }, 200, h);
      }

      const user = await getUser(req, env);
      if (!user) return json({ error: 'Bitte anmelden' }, 401, h);

      if (p === '/lk/token' && req.method === 'POST') {
        if (!env.LK_URL || !env.LK_API_KEY || !env.LK_API_SECRET) return json({ error: 'Video ist nicht eingerichtet' }, 501, h);
        const b = await req.json().catch(() => ({}));
        if (!(await isMember(user, env))) return json({ error: 'Dein Konto ist noch nicht freigegeben' }, 403, h);
        const pub = !!b.publish && (await isAdmin(user, env));
        if (b.publish && !pub) return json({ error: 'Nur Admins dürfen senden' }, 403, h);
        const id = (pub ? 'cam-' : 'fan-') + user.id.slice(0, 8) + '-' + Math.random().toString(36).slice(2, 7);
        const name = String((user.user_metadata && user.user_metadata.name) || 'Fan').slice(0, 40);
        return json({ url: env.LK_URL, token: await lkToken(env, id, name, pub) }, 200, h);
      }
      if (p === '/sfu/session' && req.method === 'POST') {
        const r = await sfu(env, '/sessions/new', 'POST');
        return json(r.data, r.status, h);
      }
      if (p === '/sfu/tracks' && req.method === 'POST') {
        const b = await req.json();
        if ((b.tracks || []).some(t => t.location === 'local') && !(await isAdmin(user, env))) return json({ error: 'Nur Admins dürfen senden' }, 403, h);
        const { session, ...rest } = b;
        const r = await sfu(env, '/sessions/' + encodeURIComponent(session) + '/tracks/new', 'POST', rest);
        return json(r.data, r.status, h);
      }
      if (p === '/sfu/renegotiate' && req.method === 'PUT') {
        const { session, ...rest } = await req.json();
        const r = await sfu(env, '/sessions/' + encodeURIComponent(session) + '/renegotiate', 'PUT', rest);
        return json(r.data, r.status, h);
      }
      if (p === '/sfu/close' && req.method === 'PUT') {
        const { session, ...rest } = await req.json();
        const r = await sfu(env, '/sessions/' + encodeURIComponent(session) + '/tracks/close', 'PUT', rest);
        return json(r.data, r.status, h);
      }

      // Push-Benachrichtigungen an alle (nur Admins)
      // Neue Anmeldung: Admins per Push informieren (nur einmal pro neuem Konto, die Datenbank prüft das)
      if (p === '/push/newuser' && req.method === 'POST') {
        if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return json({ sent: 0 }, 200, h);
        const r = await fetch(env.SUPABASE_URL + '/rest/v1/rpc/pending_notify_targets', { method: 'POST', body: '{}', headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token, 'content-type': 'application/json' } });
        if (!r.ok) return json({ sent: 0 }, 200, h);
        const subs = await r.json();
        if (!Array.isArray(subs) || !subs.length) return json({ sent: 0 }, 200, h);
        const nm = String(subs[0].name || 'Jemand').slice(0, 40);
        const msg = JSON.stringify({ title: '👤 Neue Anmeldung', body: nm + ' wartet auf deine Freigabe.', url: 'https://grizzlys-club.github.io/Live/#live', tag: 'grizzlys-newuser' });
        let ok = 0; await Promise.all(subs.map(async s => { try { const st = await sendPush(s, msg, env); if (st >= 200 && st < 300) ok++; } catch (e) {} }));
        return json({ sent: ok }, 200, h);
      }
      if (p === '/push/send' && req.method === 'POST') {
        if (!env.VAPID_PRIVATE || !env.VAPID_PUBLIC) return json({ error: 'Push ist nicht eingerichtet' }, 501, h);
        if (!(await isAdmin(user, env))) return json({ error: 'Nur Admins' }, 403, h);
        const b = await req.json();
        const msg = JSON.stringify({ title: String(b.title || 'Grizzlys Live').slice(0, 80), body: String(b.body || '').slice(0, 200), url: String(b.url || '').slice(0, 300), tag: String(b.tag || 'grizzlys').slice(0, 40) });
        let r = await fetch(env.SUPABASE_URL + '/rest/v1/push_subs?select=endpoint,p256dh,auth,teams', { headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token } });
        if (!r.ok) r = await fetch(env.SUPABASE_URL + '/rest/v1/push_subs?select=endpoint,p256dh,auth', { headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token } });
        if (!r.ok) return json({ error: 'Abos konnten nicht geladen werden' }, 500, h);
        // Nur an Abos schicken, die alle Teams wollen oder genau dieses Team gewählt haben
        const team = String(b.team || '').slice(0, 60);
        const subs = (await r.json()).filter(s => !team || !Array.isArray(s.teams) || !s.teams.length || s.teams.includes(team));
        let ok = 0, gone = [];
        await Promise.all(subs.map(async s => { try { const st = await sendPush(s, msg, env); if (st >= 200 && st < 300) ok++; else if (st === 404 || st === 410) gone.push(s.endpoint); } catch (e) {} }));
        if (gone.length) await fetch(env.SUPABASE_URL + '/rest/v1/push_subs?endpoint=in.(' + gone.map(e => '"' + e.replace(/"/g, '') + '"').join(',') + ')', { method: 'DELETE', headers: { apikey: env.SUPABASE_KEY, authorization: 'Bearer ' + user.token } });
        return json({ sent: ok, total: subs.length, removed: gone.length }, 200, h);
      }

      // Aufnahmen hochladen (nur Admins, in Teilen)
      if (p.startsWith('/upload/')) {
        if (!env.REPLAYS) return json({ error: 'Speicher (R2) ist nicht eingerichtet' }, 501, h);
        if (!(await isAdmin(user, env))) return json({ error: 'Nur Admins' }, 403, h);
        const key = url.searchParams.get('key') || '';
        if (!okKey(key)) return json({ error: 'Ungültiger Name' }, 400, h);
        if (p === '/upload/start' && req.method === 'POST') {
          const mp = await env.REPLAYS.createMultipartUpload(key, { httpMetadata: { contentType: key.endsWith('.mp4') ? 'video/mp4' : 'video/webm' } });
          return json({ uploadId: mp.uploadId }, 200, h);
        }
        if (p === '/upload/part' && req.method === 'PUT') {
          const mp = env.REPLAYS.resumeMultipartUpload(key, url.searchParams.get('uploadId'));
          const part = await mp.uploadPart(Number(url.searchParams.get('n')), req.body);
          return json(part, 200, h);
        }
        if (p === '/upload/done' && req.method === 'POST') {
          const mp = env.REPLAYS.resumeMultipartUpload(key, url.searchParams.get('uploadId'));
          const { parts } = await req.json();
          await mp.complete(parts);
          return json({ ok: true, url: url.origin + '/replay/' + key }, 200, h);
        }
      }
      return json({ error: 'not found' }, 404, h);
    } catch (e) {
      return json({ error: String(e && e.message || e) }, 500, h);
    }
  }
};
