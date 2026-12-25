# BirdNET-Pi dashboard

A configurable, large-screen dashboard for BirdNET-Pi, meant for a monitor or TV
on the local network (for example a second Raspberry Pi in kiosk mode).

Open it at **`http(s)://<your-pi>/dashboard/`**.

It is a static React app: the built files in `homepage/dashboard/` are served by
Caddy like the rest of the web UI, so the Pi does not need Node.js and no extra
service runs. All rendering happens in the viewing browser.

## Phones and tablets

The layout is responsive: it works on a TV/monitor, an iPad in landscape or
portrait and an iPhone (portrait and landscape), with touch-sized buttons and
safe-area padding for notched screens. On iOS you can use *Share → Add to Home
Screen* to open it full-screen like an app.

## Panels

Latest bird (photo, confidence, play clip) · overview tiles · activity per hour ·
species of the day · recent detections · live spectrogram · live audio · station health.
A date picker in the top bar shows any earlier day. Tap a species to open all
its recordings (all days, or only the selected day), sorted by newest or best
confidence, with spectrograms and *Play all*. While a clip plays, a white line moves across its spectrogram. The 🗑 button deletes a
misidentified recording after a confirmation (requires the BirdNET-Pi login:
user `birdnet` and the web password from Settings).

## All species

The ☰ button in the top bar (or the *Species all time* tile) opens an overview of
every species still in the database: detections, number of days with detections,
first and last heard, highest and average confidence. Limit it to the last 30 or
7 days, sort by count, name, last heard, newest species, days or confidence,
search by name and download the list as CSV. Species first heard within the last
7 days are marked *New*. Tap a species to open its recordings.

Without the dashboard, the same summary is available in a terminal on the Pi:

```sh
~/BirdNET-Pi/scripts/species_summary.sh              # all detections
~/BirdNET-Pi/scripts/species_summary.sh 0.7          # confidence >= 0.7
~/BirdNET-Pi/scripts/species_summary.sh 0 2026-12-01 # since a date
```

## Achievements

The 🏆 button in the top bar opens a list of the species found so far and those
still missing:

- **Found** – each species with its highest-confidence detection (confidence, date
  and time) and a button that plays that recording. Every detection counts; the
  minimum confidence in the settings is ignored. A species marked *Unexpected* is
  not on the list of possible species, so it is worth a listen. Disk cleanup
  (`scripts/disk_check.sh`) deletes the best recording of each species last. If the
  clip is gone anyway, the record is shown without a play button.
- **Not found yet** – greyed out below: the species BirdNET's location model expects
  in at least one week of the year. Tap one to read about it.

The progress bar counts every species found, out of those plus the missing ones.

The possible species are computed on the Pi by `scripts/possible_species.py` from
`LATITUDE`, `LONGITUDE`, `DATA_MODEL_VERSION` and `SF_THRESH` (*Species Occurrence
Frequency Threshold*) in `birdnet.conf`; a lower threshold gives a longer list. It
runs the first time the list is opened and after a configuration change, and the
result is cached in `scripts/possible_species.json` (not in git, holds no
coordinates). No extra service runs. Species on the excluded list are left out.

## Daily rhythm and year calendar

The recordings window of a species has a *Daily rhythm* tab (*Døgnrytme*): detections
per hour of the day on a background showing daylight, for the whole period, the last 30
days or one month. It also shows the busiest hour and how long before or after sunrise
the first detection of the day typically (median) comes; that needs at least three days
and is left out for species mostly heard at night. Sunrise and sunset are computed on the
Pi from `LATITUDE` and `LONGITUDE`; the coordinates themselves are not sent. A long
period mixes early and late sunrises, so a single month gives the sharpest picture.

The 📅 button opens the *Year calendar* (*Årskalender*): one row per species and one
column per ISO week. The colour shows on how large a share of the week's days with data
the species was heard, so a week in which the station was partly off is not shown as
quieter. Point at or tap a week for the numbers; tap a species to see its daily rhythm.

Weeks without data are hatched rather than shown as silence. The database does not log
when the station was recording, so a day counts as having data when at least one bird of
any species was detected. A day off for some hours still counts as a day with data.

## Station health

The *Station health* panel (*Stationens helbred*) shows the state of the Pi:

| Reading | ! Keep an eye on it | ! Problem |
|---|---|---|
| Time since the last recording | over 1 minute (or 3 recording lengths) | over 10 minutes |
| Free space | `PURGE_THRESHOLD` reached | 98% used |
| Free space with `FULL_DISK=keep` | 10 points below `PURGE_THRESHOLD` | `PURGE_THRESHOLD` reached, recording stops |
| CPU temperature | 70 °C | 80 °C, the Pi slows down |
| Wi-Fi signal | below -70 dBm | below -80 dBm |

*Last recording* is about sound arriving from the microphone, not about detections, so
it stays fresh on a quiet night. After a restart without a working microphone it falls
back to the time of the latest detection. Where the nightly backup is set up, the panel
also shows when the PC last copied one.

Problems with recording, disk or temperature, and an overdue backup, are repeated at the
top of the dashboard. Weak Wi-Fi is only shown in the panel. Hide the panel in the
settings to turn off the alerts too. The Wi-Fi network's name is never sent.

## About the species

The recordings window of a species has a second tab, *About the species* (*Om
arten*), and a fact line next to the bird image (length and IUCN status). It shows:

- length, wingspan and weight, and the global IUCN status, from
  [Wikidata](https://www.wikidata.org) (CC0)
- the article's introduction and the sections on identification and size,
  behaviour and habitat, breeding and nesting, diet, and population and status,
  from [Wikipedia](https://www.wikipedia.org) (CC BY-SA 4.0), with a link to the
  full article

The text is taken from the Wikipedia in the dashboard's language; a topic the
Danish article lacks is filled in from English Wikipedia and marked as such.
Section headings vary between articles, so a topic is matched by keywords in the
heading (*Kendetegn*, *Levevis*, *Yngleforhold*, *Føde*, *Status* and so on); a
topic no heading matches shows *Not covered in the Wikipedia article*.

The browser fetches all of this directly from Wikimedia when the tab is opened.
Nothing goes through or is stored on the BirdNET-Pi, and results are only kept in
memory until the page is reloaded. The viewing device therefore needs internet
access; the Pi does not. Turn it off in the settings or with `info=0`.

### Compare with reference sounds

At the top of the same tab, *Compare the sound* (*Sammenlign lyden*) lists the station's
own highest-confidence recording next to up to two recordings each of song, call and
drumming from [xeno-canto](https://xeno-canto.org), where people identify the species
and rate the quality. Only quality A is used, first from Denmark and its neighbours, then
from Europe and then from the rest of the world. Recordings by different people
are preferred, then those with a single kind of sound and no other species in the background.
A white line on the spectrogram follows the playback. xeno-canto's thumbnails show the first
10 seconds; during playback the image turns the page every 10 seconds. Each links to its page and licence.

This needs a free API key:

1. Create an account on xeno-canto.org and copy the key from your
   [account page](https://xeno-canto.org/account).
2. In BirdNET-Pi, open *Tools → Settings → Reference Sounds*, paste the key and save.

The key is stored as `XENO_CANTO_API_KEY` in `/etc/birdnet/birdnet.conf` on the Pi. Never
commit it. The Pi makes the search, so the key is not sent to the browser, and neither
the station's position nor any recording is sent to xeno-canto. The sound itself plays
directly from xeno-canto in the browser, and nothing is stored on the Pi. Both the Pi
and the viewing device therefore need internet access.

xeno-canto sometimes files a species under another genus than BirdNET does. The dashboard
then uses the second part of the scientific name, but only if a single European bird
species has it, and shows the name used on xeno-canto.

## Settings

Click the ⚙ button (or press `s`) to choose and reorder panels, refresh interval,
minimum confidence, text size, theme, language (Danish/English), bird images and species info.
Settings are stored in the browser. *Copy URL with these settings* gives a link
that reproduces the layout on another screen.

URL parameters override stored settings:

| Parameter  | Example                         | Meaning                                        |
|------------|---------------------------------|------------------------------------------------|
| `widgets`  | `latest,stats,species,recent`   | Panels in order: `latest`, `stats`, `hourly`, `species`, `recent`, `spectrogram`, `audio`, `health` |
| `refresh`  | `30`                            | Seconds between updates (5–3600)               |
| `minconf`  | `0.6`                           | Only show detections at or above this          |
| `theme`    | `light`                         | `dark` (default) or `light`                    |
| `scale`    | `1.5`                           | Text size multiplier                           |
| `lang`     | `en`                            | `da` (default) or `en`                         |
| `images`   | `0`                             | Hide bird photos                               |
| `info`     | `0`                             | Hide *About the species* (no Wikipedia requests) |
| `recent`   | `20`                            | Rows in *Recent detections*                    |
| `api`      | `https://fugle-pi.local`        | Fetch data from another host                   |
| `settings` | `0`                             | Hide the ⚙ button (press `s` to open anyway)   |

## JSON API used by the dashboard

All endpoints are read-only `GET` and send `Access-Control-Allow-Origin: *`.
`date` defaults to today (`YYYY-MM-DD`), `min_confidence` to 0.

- `/api/v1/summary` – today's counts, totals and the latest detection
- `/api/v1/detections?date=&limit=&offset=&min_confidence=&species=<Sci name>`
- `/api/v1/species?date=&min_confidence=` – per-species count, max confidence, first/last time
- `/api/v1/species/all?since=YYYY-MM-DD&min_confidence=` – every species in the database (or since a date): count, days, first/last, max/avg confidence
- `/api/v1/achievements` – `found`: the best detection of every species with `count`, `first_date`, `file_exists` and `expected`; `missing`: possible species without detections (`null` if they could not be computed)
- `/api/v1/health` – `disk`, `temperature_c`, `wifi` and `recording` (`age_seconds` since the last recording); readings that are unavailable are `null`
- `/api/v1/hourly?date=&min_confidence=` – 24 detection counts, one per hour
- `/api/v1/rhythm?species=<Sci name>&from=&to=&min_confidence=` – 24 hours with `count` and `days`, the `sun`'s earliest and latest rise and set and `first_after_sunrise` (median), all in minutes
- `/api/v1/calendar?year=&min_confidence=` – ISO weeks with `recorded_days`, and per species `week_days` and `week_counts`
- `/api/v1/reference?species=<Sci name>` – recordings from xeno-canto to compare with; `status` is `ok`, `no_key`, `bad_key` or `unavailable`
- `/api/v1/recordings?species=<Sci name>&date=all|YYYY-MM-DD&sort=newest|confidence&limit=&offset=` – recordings of one species, with `file_exists` for clips removed by disk cleanup
- `POST /api/v1/recordings/delete` with JSON `{"date": "YYYY-MM-DD", "file_name": "..."}` – deletes the database row, clip and spectrogram (basic auth `birdnet` + web password, JSON content type required)
- `/api/v1/image/<Sci name>` – bird photo (existing endpoint)

## Development

```sh
cd dashboard
npm install
BIRDNET_URL=https://fugle-pi.local npm run dev   # proxies API calls to the Pi
npm run build                                    # writes ../homepage/dashboard/index.php + assets
```

Commit the rebuilt `homepage/dashboard/` together with source changes.

## Kiosk on a second Raspberry Pi

On Raspberry Pi OS with desktop, autostart Chromium in kiosk mode, e.g. in
`~/.config/labwc/autostart`:

```sh
chromium-browser --kiosk --noerrdialogs --disable-infobars \
  --autoplay-policy=no-user-gesture-required \
  "https://fugle-pi.local/dashboard/?settings=0&scale=1.4" &
```

If the BirdNET-Pi Caddyfile uses `tls internal`, the kiosk must trust Caddy's
local root certificate. Copy it from the BirdNET-Pi
(`/var/lib/caddy/.local/share/caddy/pki/authorities/local/root.crt`) and import it
into Chromium's store on the kiosk:

```sh
sudo apt install libnss3-tools
certutil -d sql:$HOME/.pki/nssdb -A -t "C,," -n "BirdNET-Pi Caddy" -i root.crt
```
