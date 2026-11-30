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
| `data/besj.json`, `logos/` | Werden vom Skript erstellt, nicht von Hand ändern |

## Hinweis zum Admin-Login
Der Admin-Zugang ist auf dieser statischen Seite nur einfach geschützt.
Richtig sicher wird er erst mit einem Backend (geplant: Supabase).
