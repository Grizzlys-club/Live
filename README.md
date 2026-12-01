# Grizzlys Live

Livestream-Webseite der Grizzlys (Unihockey am Greifensee).

**Online:** https://grizzlys-club.github.io/live/

## Was drin ist
- Livestreams mit Countdown, Intro- und Outro-Werbung
- Kamera-Pult für Admins: Tore, 2-Minuten-Strafen, Chancen, Zeit, Drittel
- Herren und U18 mit 2 Dritteln, Nachwuchs (BESJ-Liga) nur mit Zeit (max. 20 Min.)
- Spielplan und Resultate von Herren und U18
- Alle Nachwuchsspiele und Tabellen der BESJ-Liga Zone Zürich (automatisch aktualisiert)
- KI-Highlights, Zusammenfassung und ganzes Spiel nach jedem Stream

## Dateien
| Datei | Zweck |
|---|---|
| `index.html` | Die ganze Webseite |
| `logo.png` | Clublogo |
| `scripts/update-besj.mjs` | Holt Spiele und Tabellen von besjliga.ch |
| `.github/workflows/besj.yml` | Startet das Skript automatisch (samstags alle 10 Min., sonst alle 3 Std.) |
| `supabase/update-4.sql` | Speicher für Highlight-Clips |
| `supabase/update-3.sql` | Push-Benachrichtigungen (Abos) |
| `worker/push.js`, `scripts/gen-vapid.mjs` | Push-Versand und Schlüssel (werden automatisch erstellt) |
| `supabase/update-2.sql` | Erweiterung: Spieler, Tippspiel, Spieler des Spiels, Statistik, Highlights, Sponsoren, Admins |
| `worker/index.js` | Video-Server auf Cloudflare (Livestream an alle, Aufnahmen speichern) |
| `.github/workflows/worker.yml` | Lädt den Video-Server hoch, sobald die Cloudflare-Secrets eingetragen sind |
| `scripts/update-news.mjs`, `scripts/make-calendars.mjs` | News von grizzlys.club und Kalender (.ics) für alle Teams |
| `sw.js`, `manifest.webmanifest` | Seite als App installierbar |
| `supabase/setup.sql` | Datenbank für Login, Chat und Echtzeit-Spielstand (einmal in Supabase ausführen) |
| `data/besj.json`, `logos/` | Werden vom Skript erstellt, nicht von Hand ändern |

## Login und Echtzeit
Login, Chat, Zuschauerzahl und Spielstand laufen über Supabase (Gratis-Plan).
Admin ist nur, wer in der Tabelle `admins` steht. Schreiben darf den Spielstand nur ein Admin,
das prüft die Datenbank selbst (Row Level Security), nicht nur die Webseite.
