# Senior Assassin — game board

A local-first board for a Senior Assassin round: a live map you drop pins on, a player
list with filters, a kills log, the people hunting you, gems and perks, and a countdown to the
end of the round.

**Live:** https://numb-shocker7.github.io/senior-assassin/

Nothing about an actual game is in this repository: no data, no names, no endpoints. The board
is created in your browser and stays there.

## What it is

A static site. No build step, no server, no database, no account. Open the page and it works.

- **Map first.** Leaflet with OpenStreetMap tiles, dark by default. Click a pin to open it, drag
  a pin to move it, switch the base map between dark and standard.
- **Players.** Name, in play or eliminated, threat level, free-text location, usual times out,
  notes. Pins are coloured by status.
- **Safe zones.** Pinned in green with a ring, so they never get confused with people.
- **Kills.** Eliminator, target, date, area, how, confirmed or claimed. A confirmed kill ticks
  the target off the board automatically.
- **Threats.** Who might be hunting you, how serious, last seen, what you know.
- **Gems and perks.** Balance with quick +/- or an exact set, plus a perk list with cost and
  status.
- **Countdown.** Set the round end date and time in Setup; the header counts down live and turns
  red in the last hour.
- **Handoff.** "Copy summary" puts a plain-text readout of the whole board on the clipboard.
  Export writes the full dataset as JSON; Import reads it back.

## Optional sync (off by default)

Setup has a **Sync URL** field. Leave it empty and the app is purely local: it makes no data
requests of any kind. Paste an endpoint you control (a webhook, a Google Apps Script Web App, a
small server) and every change is POSTed there as JSON, about a second after you stop typing.
The URL is stored in your browser only, and it is left out of exported JSON so a shared export
never carries it.

The map tiles come from OpenStreetMap and the fonts from Google Fonts; those requests carry no
game data.

## Where the data lives

In this browser's local storage, on this device. Nothing is uploaded, and the site makes no
requests except for map tiles and the fonts. Clearing site data or the browser wipes it, so use
Export for backups.

## Run it locally

```bash
python3 -m http.server 8000
# open http://localhost:8000
```

## Files

- `index.html` — the whole interface
- `assets/styles.css` — theme and layout
- `assets/app.js` — state, map, rendering, persistence
