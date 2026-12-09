# F1 Info — Web Development Final Project

A responsive Formula 1 information website built with HTML, CSS, and JavaScript. The design uses red, black, and white, large headings, and direct navigation without slogans.

## Run the website

Open this folder in VS Code and use **Live Server** on `index.html`, or run:

```sh
python3 -m http.server 5500 --bind 127.0.0.1
```

Visit `http://127.0.0.1:5500`. Stop the server with `Ctrl+C`.

There is no installation, build command, API key, or framework. Opening `index.html` directly also displays the bundled data, but a local server is recommended for API requests. Internet access is needed for updated standings. The project is local; it has not been published.

## Pages and features

| Page                  | Purpose                                                                                                   |
| --------------------- | --------------------------------------------------------------------------------------------------------- |
| `index.html`          | Next race first, countdown, season links, top five drivers and teams, and the next three scheduled races. |
| `current-season.html` | 2026 calendar, 22 main driver entries, 11 teams, and additional season participants.                      |
| `2027-season.html`    | 2027 calendar, 22 drivers (confirmed lineup), and 11 teams.                                          |

- Driver portraits, team logos, and circuit layout images have local SVG placeholders.
- Driver and team views use buttons. All 22 main drivers or all 11 teams appear in their respective full tables.
- Race search matches race name, circuit, or location. Filters show all, upcoming, or past races.
- Race times can display in UTC or the visitor's device time zone, including any resulting date change.
- Next-race selection and the countdown use the device clock. A race leaves the next-race panel when its scheduled start passes; this is not a race-completion detector.
- Keyboard focus, a skip link, labeled controls, table headings, and mobile layouts support accessibility. Wide standings tables scroll horizontally on small screens.

## Files and how they work together

| File                                                    | Responsibility                                                                                           |
| ------------------------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `index.html`, `current-season.html`, `2027-season.html` | Semantic page structure, navigation, section headings, controls, and data-source links.                  |
| `style.css`                                             | Shared colors, typography, layout, tables, cards, and responsive breakpoints.                            |
| `data.js`                                               | Editable names and image paths, calendars, API identity mappings, and the dated 2026 standings snapshot. |
| `script.js`                                             | Rendering, countdown, filters, time zones, standings API requests, validation, and error handling.       |
| `assets/`                                               | Bundled SVG placeholders and favicon. Subfolders are reserved for your own pictures.                     |
| `README.md`                                             | Setup, editing instructions, presentation notes, and verification limits.                                |

Each HTML page loads `data.js` first and then `script.js`, both with `defer`. Its body has `data-season` and `data-page` attributes. JavaScript reads these to reuse the same rendering functions across all three pages. CSS Grid handles the main layout; media queries adjust it for smaller screens.

JavaScript is required for the race cards and standings. If it is disabled, navigation and links to the official calendar and results remain available with an explanation.

## Edit names, photos, and logos

Edit `drivers` and `teams` near the top of **`data.js`**. Each object has a stable `id`, a visible `name`, and an `image` path. A driver also has `teamId`.

```js
{
  "id": "norris",
  "name": "Driver 01",
  "teamId": "mclaren",
  "image": "assets/driver-placeholder.svg"
}
```

1. Put a portrait in `assets/drivers/`, for example `driver-01.jpg`.
2. Change the object's image path to `assets/drivers/driver-01.jpg`.
3. Replace the placeholder `name` when ready.
4. Put team logos in `assets/teams/` and update the corresponding team objects in the same way.

**Keep the IDs unchanged when editing display names.** IDs match live results to the correct row even when rankings change. Do not name or map images by championship position. Driver photos and team logos share a 48px square size (`--identity-size` in `style.css`) and matching row spacing. Driver photos sit inside a clipped `.driver-portrait` frame, with a top-centered 1.65× zoom for a tighter face crop. Adjust that scale to change the zoom; the original photos stay intact. Team logos remain centered and use `object-fit: contain`. All 11 teams now use official full-color SVG logos in `assets/teams/*-logo-color.svg` for sharp edges. A white backing keeps dark logo details visible on the dark site without changing brand colors. Their source URLs are recorded in `assets/teams/SOURCES.md`. Unused WebP logos and white SVG alternatives have been removed. Missing images fall back to a bundled placeholder.

The shared roster currently uses 2026 API IDs with placeholder display names on both seasons. The 2027 lineup is now confirmed: the only change from 2026 is Haas — Rafael Camara replaces Esteban Ocon. A future lineup change may require separate per-season rosters. Extra API participants are shown separately so their results are not silently discarded.

## Add track layouts and edit the calendar

Find the desired race in `seasons["2026"]` or `seasons["2027"]` in `data.js`. Change its `image` to a local file, such as `assets/tracks/yas-marina.svg`. The home panel and race card use the same path. Update both season entries when the same circuit appears twice. The generic image is an image-slot symbol, not an invented circuit outline.

Each race includes `round`, `name`, `circuit`, `location`, `countryCode`, `country`, `date`, `time`, `image`, and `id`.

- **Known time:** store a UTC date and time, for example `"date": "2026-12-06", "time": "13:00:00Z"`. Conversion to the visitor's zone is automatic.
- **Unverified time:** use `"time": null` and the circuit-local race date. The page displays **Start time TBC** and does not invent a countdown.
- A race with an unknown time remains upcoming until the end of its listed date using UTC as a temporary cutoff. Replace TBC with a verified time for precise next-race behavior.
- Calendars are bundled data, not an automatically synchronized calendar feed. Check the official schedule and edit this file when dates change.

The current page is deliberately pinned to **2026**, the current season when this project was created on 29 November 2026. It does not silently roll over in January. To add another year, copy a season page, update its title/body attributes and text, add its calendar in `data.js`, and update navigation and the roster/snapshot handling in `script.js`.

Each race also has a `countryCode` (lowercase ISO two-letter code) and a `country` label. Flags are bundled in `assets/flags/`, sourced from [FlagCDN](https://flagcdn.com/), and appear in both the next-race panel and calendar cards. When adding a country, add its SVG and both fields.

## Automatic standings updates

On the 2026 pages, the browser requests these public Jolpica endpoints on load and every five minutes while the tab is visible:

```text
https://api.jolpi.ca/ergast/f1/2026/driverStandings/?limit=100
https://api.jolpi.ca/ergast/f1/2026/constructorStandings/?limit=100
```

The year comes from the page. **Refresh standings** requests another update, with a 30-second cooldown. Requests time out after 12 seconds. Fetches bypass the browser HTTP cache (`cache: "no-store"`); the provider can still cache its responses. Both tables must contain the requested season, valid rows, and matching rounds before either replaces the displayed results. An older round cannot replace a newer round.

These are published championship standings, not live lap timing. Results become available according to the provider's update schedule. Displayed names and images stay editable; ranks, points, and wins come from the provider. The status names the included round and race. If a later scheduled race started more than three hours ago, it says that the site is awaiting that round from Jolpica; this is a publication hint, not live confirmation that the race finished. Links to the official driver and team standings are provided because provider corrections can lag.

A **6 December 2026, round 23 (Abu Dhabi)** Jolpica snapshot is bundled for presentation reliability. The status distinguishes saved results, successfully fetched results, and failed updates. Successful paired updates are saved in `localStorage` separately for each season and reused on reload after validation. A failure retains the last usable results. If browser storage is unavailable, live updates still work and the bundled snapshot remains the reload fallback. API availability, browser CORS rules, rate limits, and connectivity can affect updates. There is no background server or stored account data.

At the 6 December check, Jolpica and Formula 1 both included Abu Dhabi, but differed on Russell/Norris points and Mercedes/McLaren totals (and consequently third/fourth constructor places). This site consistently shows the Jolpica pair rather than mixing providers. Consult the linked official tables for final classifications.

The 2026 response includes 25 classified drivers because substitutes participated. The requested 22 main entries remain in the main table; three additional entries are in an expandable section. Official positions are retained, so the main table can have gaps in position numbers. A driver who represented multiple teams lists all of those teams; the app does not guess which is current from the API array order. Team points come from constructor standings and are not calculated by adding the two current drivers.

2027 starts with zero points and unassigned positions. Requests begin after its first listed race start (or its date cutoff when the time is unknown). No future championship results are fabricated.

## Sources

Calendar data checked on **29 November 2026**; the standings snapshot was refreshed from Jolpica on **6 December 2026**:

- [Official 2026 calendar](https://www.formula1.com/en/racing/2026): 23 rounds at the time of checking.
- [Official 2027 calendar](https://www.formula1.com/en/racing/2027): 24 rounds. Start times remain TBC in this project.
- [2026 calendar and UTC times from Jolpica](https://api.jolpi.ca/ergast/f1/2026/?limit=100).
- [Jolpica documentation](https://github.com/jolpica/jolpica-f1/blob/main/docs/README.md) and the standings endpoints above.
- [2026 Bahrain event in Malaysia](https://www.formula1.com/en/racing/2026/bahrain), [2027 Portugal](https://www.formula1.com/en/racing/2027/portugal), and [2027 Türkiye](https://www.formula1.com/en/racing/2027/turkey) for those circuit details.

Las Vegas illustrates a time-zone date difference: the 2026 race is on 22 November in UTC and 21 November at the circuit. The UTC date in `data.js` is intentional.

The included SVG placeholders were created for this project. Record the source and usage permission for any photos, logos, or circuit maps you add. This is an unofficial student project, not a Formula 1 product.

## Presentation walkthrough

Verification on 6 December: JavaScript syntax checks and 20 data/rendering/update checks passed, including offline fallback, cached reloads, blocked storage, mismatched rounds, invalid responses, and local image/flag paths. Live Jolpica requests returned round 23 for both tables and permitted cross-origin browser requests. Browser visual verification was unavailable in this session.

1. **Purpose:** show a simple place to find the next race, season calendar, and standings.
2. **Home:** explain why the next race appears first and demonstrate the countdown.
3. **2026:** switch driver/team tables, explain the 22 main drivers and substitute results, and show the update status.
4. **Calendar:** search a circuit, use the date filters, and change the time zone.
5. **2027:** show the full calendar and explain TBC times and unranked placeholder standings.
6. **Code:** explain the HTML structure, CSS responsive layout, and JavaScript data/rendering separation.
7. **Editing:** change one `name` or `image` in `data.js` and reload.
8. **Limitations:** explain the external API dependency, manually maintained calendar, and remaining image work.

## Team contribution record

Fill this in with the work each person actually completes before presenting.

Member and Completed work 

1. Masroor Jehangiri: Created base files, outline of the page, information system and updated tracking for race timings and points. 

2. Kero Youssef: Added real driver and team names, driver photos, team logos, and track layouts; fixed the substitute driver display.
