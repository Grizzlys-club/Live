#!/usr/bin/env python3
"""Grizzlys Live – fertige Filme schneiden (läuft auf GitHub Actions).

Nach jedem Spiel schneidet dieses Skript aus den Tor-/Chancen-Clips zwei fertige Videos:
  * Zusammenfassung (sum): Anpfiff, alle Tore und Chancen, 12 s Abklatschen.
      Tor: 8 s vor bis 7 s nach dem Knopf, dann 3 s vor bis 3 s nach in Zeitlupe (0.7x). Chance: 8 s vor bis 7 s nach, ohne Zeitlupe.
  * Highlight-Film (hl): kurz zum Teilen, ohne Titelkarten zwischen den Szenen.
      Tor: 6 s vor bis 3 s nach, dann 3 s vor bis 1 s nach in Zeitlupe. Chance: 6 s vor bis zum Knopf.
Das Ergebnis landet als eine MP4-Datei im privaten Speicher (Bucket «clips», Ordner films/).

Aufruf:
  python3 scripts/render_films.py --loop 18        # 18 Minuten lang neue Spiele abarbeiten (GitHub)
  python3 scripts/render_films.py --local row.json clips/ out/   # Test ohne Datenbank
"""
import hashlib, json, os, re, shutil, subprocess, sys, tempfile, time, urllib.parse, urllib.request, datetime

URL = os.environ.get('SUPABASE_URL', '').rstrip('/')
KEY = os.environ.get('SUPABASE_SERVICE_KEY', '')
HERE = os.path.dirname(os.path.abspath(__file__))
LOGO = os.path.join(HERE, '..', 'logo.png')
FB = os.environ.get('FONT_BUNGEE') or '/tmp/fonts/Bungee-Regular.ttf'
FI = os.environ.get('FONT_INTER') or '/usr/share/fonts/opentype/inter/Inter-ExtraBold.otf'
if not os.path.exists(FB): FB = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
if not os.path.exists(FI): FI = '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf'
MAX_MB = 46          # Supabase gratis: höchstens 50 MB pro Datei
ORANGE = '0xff6600'
TMP = None


def log(*a):
    print(time.strftime('%H:%M:%S'), *a, flush=True)


# ---------------- Datenbank / Speicher ----------------
def req(method, path, body=None, headers=None, raw=None, timeout=120):
    h = {'apikey': KEY}
    if not KEY.startswith('sb_'):  # alter service_role-Schlüssel (JWT); neue sb_secret-Schlüssel reichen im apikey-Feld
        h['authorization'] = 'Bearer ' + KEY
    h.update(headers or {})
    data = raw if raw is not None else (json.dumps(body).encode() if body is not None else None)
    if body is not None and raw is None:
        h.setdefault('content-type', 'application/json')
    r = urllib.request.Request(URL + path, data=data, method=method, headers=h)
    with urllib.request.urlopen(r, timeout=timeout) as res:
        b = res.read()
        return json.loads(b) if b and res.headers.get('content-type', '').startswith('application/json') else b


def clip_name(u):
    m = re.search(r'/clips/([^?]+)', u)
    return urllib.parse.unquote(m.group(1)) if m else None


def download(u, dst):
    n = clip_name(u)
    if not n:
        raise ValueError('kein Clip: ' + u)
    b = req('GET', '/storage/v1/object/clips/' + urllib.parse.quote(n), timeout=300)
    with open(dst, 'wb') as f:
        f.write(b)


def upload(path, name):
    with open(path, 'rb') as f:
        req('POST', '/storage/v1/object/clips/' + urllib.parse.quote(name), raw=f.read(),
            headers={'content-type': 'video/mp4', 'x-upsert': 'true', 'cache-control': '3600'}, timeout=600)


# ---------------- Hilfen ----------------
def ff(args):
    p = subprocess.run(['ffmpeg', '-hide_banner', '-loglevel', 'error', '-y'] + args, capture_output=True, text=True)
    if p.returncode:
        raise RuntimeError('ffmpeg: ' + p.stderr[-1500:])


def probe(path):
    p = subprocess.run(['ffprobe', '-v', 'error', '-show_entries', 'format=duration:stream=codec_type', '-of', 'json', path], capture_output=True, text=True)
    j = json.loads(p.stdout or '{}')
    dur = float((j.get('format') or {}).get('duration') or 0)
    kinds = [s.get('codec_type') for s in j.get('streams', [])]
    if not dur or dur > 1e5:  # MediaRecorder-Dateien ohne Längenangabe: Länge durch Lesen bestimmen
        q = subprocess.run(['ffprobe', '-v', 'error', '-select_streams', 'v:0', '-show_entries', 'packet=pts_time', '-of', 'csv=p=0', path], capture_output=True, text=True)
        ts = [float(x) for x in q.stdout.split() if re.match(r'^[\d.]+$', x)]
        dur = max(ts) if ts else 10
    return dur, 'audio' in kinds


def txt(s):
    """Text für drawtext über eine Datei (keine Probleme mit Sonderzeichen)."""
    global TMP
    p = os.path.join(TMP, 't%06d.txt' % len(os.listdir(TMP)))
    with open(p, 'w', encoding='utf-8') as f:
        f.write(s)
    return p.replace(':', r'\:')


def is_g(n):
    return bool(re.match(r'^(Grizzlys|Unihockey am Greifensee)', str(n or '')))


def g_tag(n):
    w = [x for x in re.sub(r'^(Grizzlys|Unihockey am Greifensee)\s*', '', str(n), flags=re.I).split() if x and not re.match(r'^U\d+[A-Z]?$', x, re.I) and x.lower() not in ('and', 'und', '&')]
    return w[0][:3].upper() if w else ''


def ab(n, o=None):
    """Kürzel für die Anzeigetafel. Bei Grizzlys gegen Grizzlys: Zusatz des Teams (schwarz → SCH, orange → ORA …)."""
    if is_g(n):
        if o is None or not is_g(o) or o == n:
            return 'GRI'
        a, b = g_tag(n), g_tag(o)
        if not a or a == b:
            ua = (re.search(r'U\d+', str(n), re.I) or [''])[0].upper()
            ub = (re.search(r'U\d+', str(o), re.I) or [''])[0].upper()
            if ua and ua != ub:
                return ua
            return (a[:2] if a else 'GR') + ('1' if str(n) < str(o) else '2')
        return a
    return re.sub(r'^(UHC|FB|UH|TV)\s+', '', str(n), flags=re.I)[:3].upper()


# ---------------- Schnittplan ----------------
def files_of(ev, local):
    out = []
    for u in ev.get('clip') or []:
        m = re.search(r'-(\d+(?:\.\d+)?)-[a-z0-9]+\.(?:webm|mp4)$', u, re.I)
        if m and u in local:
            out.append({'u': u, 't0': float(m.group(1)), 'p': local[u]['p'], 'dur': local[u]['dur'], 'a': local[u]['a']})
    out.sort(key=lambda x: x['t0'])
    for i, f in enumerate(out):
        nxt = out[i + 1]['t0'] if i + 1 < len(out) else 1e9
        f['t1'] = min(nxt, f['t0'] + f['dur'])
    return out


def cut(files, W0, W1, rate):
    P = []
    for f in files:
        a, b = max(W0, f['t0']), min(W1, f['t1'])
        if b - a < .3:
            continue
        P.append({'f': f, 'from': a - f['t0'], 'len': b - a, 'g0': a, 'rate': rate})
    return P


def plan(row, kind):
    ev = [e for e in (row.get('events') or [])]
    ev.sort(key=lambda e: float(e.get('t') or 0))
    h = a = 0
    out = []
    for e in ev:
        before = (h, a)
        if e.get('k') == 'goal':
            if e.get('s') == 'a':
                a += 1
            else:
                h += 1
        after = (h, a)
        e = dict(e, _b=before, _a=after)
        if kind == 'hl' and not (e.get('k') in ('goal', 'chance') and e.get('clip')) and e.get('k') != 'goal':
            continue
        if kind == 'sum' and not (e.get('k') in ('goal', 'chance') or (e.get('m') and e.get('clip'))):
            continue
        out.append(e)
    return out


# ---------------- Bausteine rendern ----------------
class R:
    def __init__(s, W, H, vb):
        s.W, s.H, s.vb = W, H, vb
        s.n = 0
        s.parts = []

    def enc(s):
        # Zwischenstück: fast verlustfrei, Grösse egal
        return ['-c:v', 'libx264', '-preset', 'veryfast', '-crf', '16', '-pix_fmt', 'yuv420p', '-r', '30',
                '-c:a', 'pcm_s16le', '-ar', '48000', '-ac', '2', '-f', 'matroska']

    def out(s):
        s.n += 1
        p = os.path.join(TMP, 'part%04d.mkv' % s.n)
        s.parts.append(p)
        return p

    def card(s, lines, dur, logo=False):
        W, H = s.W, s.H
        k = H / 1080
        vf = []
        y = H / 2 - (len(lines) - 1) * 70 * k / 2 + (60 * k if logo else 0)
        for (t, size, col, font) in lines:
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=%s:x=(w-text_w)/2:y=%d-text_h/2:alpha='min(1,t/0.35)'"
                      % (FB if font == 'b' else FI, txt(t), int(size * k), col, int(y)))
            y += size * 1.25 * k
        flt = "[0:v]format=yuv420p,vignette=PI/4[bg];"
        if logo:
            flt += "[2:v]scale=%d:-1[lg];[bg][lg]overlay=(W-w)/2:%d[bg2];[bg2]%s[v]" % (int(170 * k), int(H / 2 - 270 * k), ','.join(vf))
        else:
            flt += "[bg]%s[v]" % ','.join(vf)
        args = ['-f', 'lavfi', '-i', 'color=c=0x140c06:s=%dx%d:r=30:d=%.2f' % (W, H, dur),
                '-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
        if logo:
            args += ['-loop', '1', '-t', '%.2f' % dur, '-i', LOGO]
        ff(args + ['-filter_complex', flt, '-map', '[v]', '-map', '1:a', '-t', '%.2f' % dur] + s.enc() + [s.out()])

    def piece(s, pc, row, ev, slow, goal_at=None, label=None):
        W, H = s.W, s.H
        k = H / 1080
        f = pc['f']
        rate = pc['rate']
        length = pc['len'] / rate
        home, away = row.get('home', ''), row.get('away', '')
        b, a = ev['_b'], ev['_a']
        # Anzeigetafel oben links
        sx, sy, sw, sh = int(40 * k), int(36 * k), int(470 * k), int(64 * k)
        fs = int(30 * k)
        sc_b = '%s   %d : %d   %s' % (ab(home, away), b[0], b[1], ab(away, home))
        sc_a = '%s   %d : %d   %s' % (ab(home, away), a[0], a[1], ab(away, home))
        vf = ["scale=%d:%d:force_original_aspect_ratio=decrease,pad=%d:%d:(ow-iw)/2:(oh-ih)/2:color=black,fps=30,setpts=(PTS-STARTPTS)/%s" % (W, H, W, H, rate),
              "drawbox=x=%d:y=%d:w=%d:h=%d:color=black@0.78:t=fill" % (sx, sy, sw, sh),
              "drawbox=x=%d:y=%d:w=%d:h=%d:color=%s@1:t=fill" % (sx + sw, sy, int(110 * k), sh, ORANGE)]
        clock = ev.get('c') or ''
        if goal_at is not None and not slow:
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:x=%d:y=%d-text_h/2:enable='lt(t,%.2f)'" % (FI, txt(sc_b), fs, sx + int(22 * k), sy + sh // 2, goal_at))
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:x=%d:y=%d-text_h/2:enable='gte(t,%.2f)'" % (FI, txt(sc_a), fs, sx + int(22 * k), sy + sh // 2, goal_at))
        else:
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:x=%d:y=%d-text_h/2" % (FI, txt(sc_a if slow else sc_b), fs, sx + int(22 * k), sy + sh // 2))
        if clock:
            # Spieluhr läuft im Film mit: Uhr beim Knopf + vergangene Spielzeit (in der Zeitlupe entsprechend langsamer)
            base = ev.get('ck')
            if base is None:
                m = re.match(r'(\d+):(\d+)', str(clock))
                base = int(m.group(1)) * 60 + int(m.group(2)) if m else None
            if base is not None and ev.get('m') != 'end':
                run = ev.get('cr') is not False
                off = float(base) + ((pc['g0'] - float(ev.get('t') or 0)) if run else 0)
                rr = rate if run else 0
                expr = 'max(0,floor(%.3f+t*%.3f))' % (off, rr)
                clk = '%%{eif:floor(%s/60):d:2}:%%{eif:mod(%s,60):d:2}' % (expr, expr)
            else:
                clk = clock
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=black:x=%d-text_w/2:y=%d-text_h/2" % (FI, txt(clk), int(26 * k), sx + sw + int(55 * k), sy + sh // 2))
        if slow:
            tag = 'DER ABSCHLUSS · ZEITLUPE' if ev.get('k') == 'goal' else 'DIE CHANCE · ZEITLUPE'
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=black:box=1:boxcolor=%s@1:boxborderw=%d:x=w-text_w-%d:y=%d" % (FI, txt(tag), int(24 * k), ORANGE, int(14 * k), int(54 * k), int(48 * k)))
        # Tor-Bauchbinde unten links (nur Echtzeit, 4 s ab dem Tor)
        if goal_at is not None and not slow:
            who = away if ev.get('s') == 'a' else home
            t1 = 'TOOOR!' if is_g(who) else 'TOR'
            t2 = ((ev.get('sc') + ' · ') if ev.get('sc') else '') + '%s · %d:%d' % (who, a[0], a[1])
            en = "enable='between(t,%.2f,%.2f)'" % (goal_at, goal_at + 4)
            by = H - int(150 * k)
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:box=1:boxcolor=%s@1:boxborderw=%d:x=%d:y=%d:%s" % (FB, txt(t1), int(52 * k), ORANGE, int(16 * k), int(56 * k), by, en))
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:box=1:boxcolor=black@0.8:boxborderw=%d:x=%d:y=%d:%s" % (FI, txt(t2), int(28 * k), int(12 * k), int(56 * k), by + int(84 * k), en))
        elif ev.get('k') == 'chance' and not slow and goal_at is not None:
            en = "enable='between(t,%.2f,%.2f)'" % (goal_at, goal_at + 3)
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=black:box=1:boxcolor=0xf0b43c@1:boxborderw=%d:x=%d:y=%d:%s" % (FB, txt('CHANCE'), int(44 * k), int(14 * k), int(56 * k), H - int(130 * k), en))
        if label:
            vf.append("drawtext=fontfile='%s':textfile='%s':fontsize=%d:fontcolor=white:box=1:boxcolor=black@0.8:boxborderw=%d:x=%d:y=h-%d:enable='lt(t,2.5)'" % (FI, txt(label), int(30 * k), int(12 * k), int(56 * k), int(150 * k)))
        vf.append("format=yuv420p")
        flt = "[0:v]%s[v0];[1:v]scale=%d:-1,format=rgba,colorchannelmixer=aa=0.9[lg];[v0][lg]overlay=W-w-%d:H-h-%d[v]" % (','.join(vf), int(70 * k), int(36 * k), int(30 * k))
        args = ['-ss', '%.3f' % pc['from'], '-t', '%.3f' % pc['len'], '-i', f['p'], '-loop', '1', '-t', '%.3f' % length, '-i', LOGO]
        if f['a'] and rate == 1:
            flt += ";[0:a]aresample=48000,aformat=channel_layouts=stereo,afade=t=in:d=0.15,apad[a]"
            amap = '[a]'
        else:
            args += ['-f', 'lavfi', '-i', 'anullsrc=r=48000:cl=stereo']
            amap = '2:a'
        ff(args + ['-filter_complex', flt, '-map', '[v]', '-map', amap, '-t', '%.3f' % length] + s.enc() + [s.out()])

    def concat(s, dst):
        lst = os.path.join(TMP, 'list.txt')
        with open(lst, 'w') as f:
            for p in s.parts:
                f.write("file '%s'\n" % p)
        # alles zusammen neu kodieren: gleichmässig 30 Bilder/s, Ton ohne Lücken -> läuft überall flüssig (auch in Fotos)
        ff(['-f', 'concat', '-safe', '0', '-i', lst,
            '-vf', 'fps=30,setpts=N/30/TB,format=yuv420p', '-af', 'aresample=async=1000:first_pts=0,apad',
            '-c:v', 'libx264', '-preset', 'veryfast', '-profile:v', 'high', '-level', '4.1', '-pix_fmt', 'yuv420p',
            '-b:v', '%dk' % s.vb, '-maxrate', '%dk' % int(s.vb * 1.4), '-bufsize', '%dk' % int(s.vb * 2), '-g', '60', '-r', '30',
            '-c:a', 'aac', '-b:a', '128k', '-ar', '48000', '-ac', '2', '-shortest', '-movflags', '+faststart', dst])


SLOW = .7


def windows(e, kind):
    """(Echtzeit-Fenster, Zeitlupen-Fenster oder None) relativ zur Knopf-Zeit t"""
    if e.get('m') == 'start':
        return (-10, 4), None
    if e.get('m') == 'end':
        return (0, 12), None
    goal = e.get('k') == 'goal'
    if kind == 'hl':
        return ((-6, 3), (-3, 1)) if goal else ((-6, 0), None)
    return ((-8, 7), (-3, 3)) if goal else ((-8, 7), None)


def scene_secs(e, kind):
    if not e.get('clip'):
        return 3
    rt, sl = windows(e, kind)
    card = .7 if kind == 'sum' else 0
    return card + (rt[1] - rt[0]) + ((sl[1] - sl[0]) / SLOW if sl else 0)


def render(row, kind, local, dst):
    global TMP
    evs = plan(row, kind)
    if not evs:
        return None
    total = 3 + sum(scene_secs(e, kind) for e in evs) + 3.5
    vb = int(min(4500, (MAX_MB * 8 * 1024 / total) - 160))
    W, H = (1920, 1080) if vb >= 2400 else (1280, 720)
    vb = max(700, vb)
    log('  %s: %d Szenen, ca. %.0f s, %dx%d @ %d kbit' % (kind, len(evs), total, W, H, vb))
    r = R(W, H, vb)
    home, away = row.get('home', ''), row.get('away', '')
    hh, aa = row.get('h', 0), row.get('a', 0)
    title = 'ZUSAMMENFASSUNG' if kind == 'sum' else 'HIGHLIGHTS'
    r.card([('GRIZZLYS LIVE', 76, 'white', 'b'), (title, 34, ORANGE, 'i'), ('%s   %d : %d   %s' % (home, hh, aa, away), 38, 'white', 'i')], 3, logo=True)
    for e in evs:
        goal = e.get('k') == 'goal'
        who = away if e.get('s') == 'a' else home
        t = float(e.get('t') or 0)
        if e.get('m') == 'start':
            ttl, sub = 'ANPFIFF', '%s – %s' % (home, away)
        elif e.get('m') == 'end':
            ttl, sub = 'ABKLATSCHEN', 'Abpfiff · %d:%d' % e['_a']
        else:
            ttl, sub = ('TOR' if goal else 'CHANCE'), (e.get('c') or '') + ((' · ' + who) if goal else '')
        if kind == 'sum':
            r.card([(ttl, 150, 'white' if goal or e.get('m') else '0xf0b43c', 'b'), (sub, 30, '0xffd5b8', 'i')], .7)
        files = files_of(e, local)
        if not files:
            if goal:
                r.card([('TOOOR!' if is_g(who) else 'TOR', 120, ORANGE, 'b'), (((e.get('sc') + ' · ') if e.get('sc') else '') + '%s · %d:%d' % (who, e['_a'][0], e['_a'][1]), 32, 'white', 'i'), ('kein Video zu dieser Szene', 24, '0x999999', 'i')], 3)
            continue
        rt, sl = windows(e, kind)
        P = cut(files, t + rt[0], t + rt[1], 1)
        for j, pc in enumerate(P):
            at = (t - pc['g0']) if pc['g0'] <= t <= pc['g0'] + pc['len'] + .05 else None
            if e.get('m'):
                at = None
            lbl = None
            if kind == 'hl' and j == 0:
                lbl = ('TOR' if goal else 'CHANCE') + ((' · ' + e.get('c')) if e.get('c') else '')
            r.piece(pc, row, e, False, at if (goal or e.get('k') == 'chance') else None, lbl)
        if sl:
            for pc in cut(files, t + sl[0], t + sl[1], SLOW):
                r.piece(pc, row, e, True)
    if kind == 'sum':
        sc = {}
        for e in evs:
            who = away if e.get('s') == 'a' else home
            if e.get('k') == 'goal' and e.get('sc') and is_g(who):
                sc[e['sc']] = sc.get(e['sc'], 0) + 1
        top = sorted(sc.items(), key=lambda x: -x[1])[:3]
        if top:
            r.card([('TORSCHÜTZEN', 60, ORANGE, 'b')] + [('%s   %d %s' % (n, c, 'Tor' if c == 1 else 'Tore'), 40, 'white', 'i') for n, c in top], 3.2)
    r.card([('FINAL', 34, ORANGE, 'i'), ('%d : %d' % (hh, aa), 150, 'white', 'b'), ('%s – %s' % (home, away), 30, 'white', 'i'), ('grizzlys-club.github.io/Live', 22, '0xaaaaaa', 'i')], 3.5, logo=True)
    r.concat(dst)
    mb = os.path.getsize(dst) / 1048576
    log('  fertig: %.1f MB' % mb)
    if mb > 49.5:  # zur Sicherheit nochmals kleiner
        small = dst + '.s.mp4'
        vb2 = int(vb * 46 / mb)
        ff(['-i', dst, '-c:v', 'libx264', '-preset', 'veryfast', '-b:v', '%dk' % vb2, '-maxrate', '%dk' % int(vb2 * 1.3), '-bufsize', '%dk' % (vb2 * 2), '-c:a', 'copy', '-movflags', '+faststart', small])
        os.replace(small, dst)
        log('  verkleinert: %.1f MB' % (os.path.getsize(dst) / 1048576))
    return dst


def ev_hash(row):
    keep = [{k: e.get(k) for k in ('t', 'k', 'm', 's', 'sc', 'c', 'ck', 'cr', 'clip')} for e in (row.get('events') or []) if e.get('k') in ('goal', 'chance') or e.get('m')]
    s = json.dumps(['v5', row.get('home'), row.get('away'), row.get('h'), row.get('a'), keep], sort_keys=True)
    return hashlib.sha1(s.encode()).hexdigest()[:10]


def process(row):
    global TMP
    TMP = tempfile.mkdtemp(prefix='film-')
    try:
        hsh = ev_hash(row)
        urls = sorted({u for e in row.get('events') or [] for u in (e.get('clip') or [])})
        local = {}
        for i, u in enumerate(urls):
            p = os.path.join(TMP, 'clip%03d%s' % (i, os.path.splitext(clip_name(u) or 'x.mp4')[1] or '.mp4'))
            try:
                download(u, p)
                dur, has_a = probe(p)
                local[u] = {'p': p, 'dur': dur, 'a': has_a}
            except Exception as e:
                log('  Clip fehlt:', clip_name(u), e)
        log('  %d von %d Clips geladen' % (len(local), len(urls)))
        films = {'h': hsh, 'at': datetime.datetime.now(datetime.timezone.utc).strftime('%Y-%m-%dT%H:%M:%SZ')}
        safe = re.sub(r'[^a-z0-9-]', '', row['key'].lower())[:50]
        for kind in ('sum', 'hl'):
            dst = os.path.join(TMP, '%s.mp4' % kind)
            if render(row, kind, local, dst):
                name = 'films/%s-%s-%s.mp4' % (safe, kind, hsh)
                upload(dst, name)
                films[kind] = name
                log('  hochgeladen:', name)
        old = row.get('films') or {}
        gone = [old[k] for k in ('sum', 'hl') if isinstance(old.get(k), str) and old.get(k) != films.get(k)]
        if gone:
            try:
                req('DELETE', '/storage/v1/object/clips', body={'prefixes': gone})
            except Exception as e:
                log('  alte Filme nicht gelöscht:', e)
        req('PATCH', '/rest/v1/games_played?key=eq.' + urllib.parse.quote(row['key']), body={'films': films}, headers={'prefer': 'return=minimal'})
        log('  gespeichert.')
    finally:
        shutil.rmtree(TMP, ignore_errors=True)


def todo():
    since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(days=14)).strftime('%Y-%m-%dT%H:%M:%SZ')
    rows = req('GET', '/rest/v1/games_played?select=*&ended_at=not.is.null&ended_at=gt.' + urllib.parse.quote(since) + '&order=ended_at.desc&limit=20')
    out = []
    for r in rows or []:
        try:
            end = datetime.datetime.fromisoformat(str(r['ended_at']).replace('Z', '+00:00'))
        except Exception:
            continue
        if (datetime.datetime.now(datetime.timezone.utc) - end).total_seconds() < 75:
            continue  # die letzten Clips sind evtl. noch im Upload
        f = r.get('films') or {}
        if f.get('h') != ev_hash(r) and not (f.get('fail') == ev_hash(r) and f.get('n', 0) >= 2):
            out.append(r)
    return out


def busy():
    """Wurde in den letzten 3 Stunden gestreamt? Dann bleibt der Server wach (startet sich selbst neu)."""
    since = (datetime.datetime.now(datetime.timezone.utc) - datetime.timedelta(hours=3)).strftime('%Y-%m-%dT%H:%M:%SZ')
    try:
        a = req('GET', '/rest/v1/live_state?select=id&updated_at=gt.' + urllib.parse.quote(since) + '&limit=1')
        b = req('GET', '/rest/v1/games_played?select=key&created_at=gt.' + urllib.parse.quote(since) + '&limit=1')
        return bool(a) or bool(b)
    except Exception:
        return False


def main():
    a = sys.argv[1:]
    if a[:1] == ['--local']:
        global TMP
        row = json.load(open(a[1]))
        src, outd = a[2], a[3]
        os.makedirs(outd, exist_ok=True)
        TMP = tempfile.mkdtemp(prefix='film-')
        local = {}
        for e in row['events']:
            for u in e.get('clip') or []:
                p = os.path.join(src, clip_name(u) or os.path.basename(u))
                if u not in local and os.path.exists(p):
                    dur, has_a = probe(p)
                    local[u] = {'p': p, 'dur': dur, 'a': has_a}
        for kind in ('sum', 'hl'):
            render(row, kind, local, os.path.join(outd, kind + '.mp4'))
        return
    if not URL or not KEY:
        log('SUPABASE_SERVICE_KEY fehlt noch – nichts zu tun.')
        return
    minutes = float(a[a.index('--loop') + 1]) if '--loop' in a else 0
    stop = time.time() + minutes * 60
    while True:
        try:
            for r in todo():
                log('Spiel', r['key'], r.get('home'), '–', r.get('away'))
                try:
                    process(r)
                except Exception as e:
                    log('  FEHLER:', e)
                    f = r.get('films') or {}
                    n = f.get('n', 0) + 1 if f.get('fail') == ev_hash(r) else 1
                    try:
                        req('PATCH', '/rest/v1/games_played?key=eq.' + urllib.parse.quote(r['key']), body={'films': {**{k: v for k, v in f.items() if k in ('sum', 'hl')}, 'fail': ev_hash(r), 'n': n, 'err': str(e)[:300]}}, headers={'prefer': 'return=minimal'})
                    except Exception:
                        pass
        except Exception as e:
            log('Abfrage fehlgeschlagen:', e)
        if time.time() > stop - 30:
            break
        time.sleep(15)
    if busy():
        open('/tmp/again', 'w').write('1')
        log('Heute wird gestreamt – der Server bleibt wach.')


if __name__ == '__main__':
    main()
