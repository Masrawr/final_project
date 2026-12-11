/* Shared page behavior. data.js must load before this file. */
"use strict";

const season = Number(document.body.dataset.season);
const isHome = document.body.dataset.page === "home";
const races = F1_DATA.seasons[season];
let timeZone = "UTC";
let raceFilter = "all";
let standingsView = "drivers";
let isRefreshing = false;
let lastRefresh = 0;
const storageKey = `f1-standings-${season}`;
let results = savedStandings();
let statusMessage = results
  ? standingsStatus("Saved Jolpica results")
  : "Season has not started · No championship positions yet";

const byId = (id) => document.getElementById(id);
const pad = (value) => String(value).padStart(2, "0");

// Escape local edits and API content before inserting them into HTML.
function escapeHTML(value) {
  return String(value).replace(
    /[&<>"']/g,
    (character) =>
      ({
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;",
      })[character],
  );
}

function imageMarkup(src, alt, className = "") {
  return `<img src="${escapeHTML(src)}" alt="${escapeHTML(alt)}" class="${className}" loading="lazy">`;
}

function countryMarkup(race) {
  return `<span class="race-country">${imageMarkup(`assets/flags/${race.countryCode}.svg`, "", "country-flag")}${escapeHTML(race.country)}</span>`;
}

// An accidental missing photo falls back to the bundled placeholder.
document.addEventListener(
  "error",
  (event) => {
    const img = event.target;
    if (img.tagName !== "IMG" || img.dataset.fallback) return;
    // Keep the country name if its flag is missing, rather than showing a portrait.
    if (img.classList.contains("country-flag")) {
      img.hidden = true;
      return;
    }
    img.dataset.fallback = "true";
    img.src =
      img.classList.contains("track-image") || img.closest(".hero-track")
        ? "assets/track-placeholder.svg"
        : img.closest(".team-identity")
          ? "assets/team-placeholder.svg"
          : "assets/driver-placeholder.svg";
  },
  true,
);

function raceTimestamp(race) {
  // Unknown start times remain eligible throughout their displayed calendar day.
  return Date.parse(`${race.date}T${race.time || "23:59:59Z"}`);
}

function formatRace(race) {
  const date = new Date(`${race.date}T${race.time || "12:00:00Z"}`);
  const zone = race.time ? timeZone : "UTC";
  const dateText = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: zone,
  }).format(date);
  const timeText = race.time
    ? new Intl.DateTimeFormat("en-GB", {
        hour: "2-digit",
        minute: "2-digit",
        timeZoneName: "short",
        timeZone: zone,
      }).format(date)
    : "Start time TBC · Circuit local date";
  return { dateText, timeText };
}

function nextRace() {
  const available = isHome ? Object.values(F1_DATA.seasons).flat() : races;
  return available
    .filter((race) => raceTimestamp(race) > Date.now())
    .sort((a, b) => raceTimestamp(a) - raceTimestamp(b))[0];
}

function countdown(race) {
  if (!race.time) return "Start time TBC";
  const seconds = Math.max(
    0,
    Math.floor((raceTimestamp(race) - Date.now()) / 1000),
  );
  return `${Math.floor(seconds / 86400)}d ${pad(Math.floor(seconds / 3600) % 24)}h ${pad(Math.floor(seconds / 60) % 60)}m ${pad(seconds % 60)}s`;
}

function renderNextRace() {
  const race = nextRace();
  if (!race) {
    byId("next-race").innerHTML =
      `<div class="hero-copy"><p class="eyebrow">Race calendar</p><h2 class="hero-title">Season complete</h2><p>No upcoming races in the available calendar.</p><a href="2027-season.html">View 2027 Season</a></div>`;
    return;
  }
  const { dateText, timeText } = formatRace(race);
  const titleTag = isHome ? "h1" : "h2";
  byId("next-race").innerHTML = `
    <div class="race-hero">
      <div class="hero-copy">
        <div class="hero-meta"><span class="tag">Next race</span><span>${race.date.slice(0, 4)} · Round ${pad(race.round)}</span></div>
        <${titleTag} class="hero-title">${escapeHTML(race.name)}</${titleTag}>
        ${countryMarkup(race)}
        <p class="hero-circuit">${escapeHTML(race.circuit)}<br>${escapeHTML(race.location)}</p>
        <a class="hero-link" href="#calendar">View race calendar</a>
      </div>
      <figure class="hero-track">${imageMarkup(race.image, `${race.circuit} — ${race.image.includes("placeholder") ? "track layout placeholder" : "track layout"}`)}<figcaption>${escapeHTML(race.circuit)}</figcaption></figure>
    </div>
    <dl class="race-facts">
      <div><dt>Race date</dt><dd>${dateText}</dd></div>
      <div><dt>Race start</dt><dd>${timeText}</dd></div>
      <div><dt>Starts in</dt><dd id="countdown">${countdown(race)}</dd></div>
    </dl>`;
}

function renderCalendar() {
  const query = (byId("race-search")?.value || "").trim().toLowerCase();
  let visible = races.filter((race) => {
    const upcoming = raceTimestamp(race) > Date.now();
    const matchesDate =
      raceFilter === "all" ||
      (raceFilter === "upcoming" ? upcoming : !upcoming);
    const matchesSearch = `${race.name} ${race.circuit} ${race.location}`
      .toLowerCase()
      .includes(query);
    return matchesDate && matchesSearch;
  });
  if (isHome)
    visible = Object.values(F1_DATA.seasons)
      .flat()
      .filter((race) => raceTimestamp(race) > Date.now())
      .sort((a, b) => raceTimestamp(a) - raceTimestamp(b))
      .slice(0, 3);
  byId("calendar-count").textContent = isHome
    ? `${visible.length} upcoming races · Times shown in ${timeZone}`
    : `${visible.length} of ${races.length} races · Times shown in ${timeZone}`;
  byId("race-grid").innerHTML = visible.length
    ? visible
        .map((race) => {
          const { dateText, timeText } = formatRace(race);
          return `<article class="race-card">
      <div class="card-top"><span>${race.date.slice(0, 4)} · Round ${pad(race.round)}</span><span class="race-state">${raceTimestamp(race) > Date.now() ? "Upcoming" : "Past"}</span></div>
      ${imageMarkup(race.image, `${race.circuit} — ${race.image.includes("placeholder") ? "track layout placeholder" : "track layout"}`, "track-image")}
      <div class="card-body">${countryMarkup(race)}<h3>${escapeHTML(race.name)}</h3><p>${escapeHTML(race.circuit)}<br>${escapeHTML(race.location)}</p><time class="card-date" datetime="${race.date}${race.time ? `T${race.time}` : ""}">${dateText}</time><div class="card-time">${timeText}</div></div>
    </article>`;
        })
        .join("")
    : '<p class="empty-state">No races match this selection. Try another search or filter.</p>';
}

function teamIdentity(id) {
  const team = F1_DATA.teams.find((item) => item.id === id);
  return team || { name: "Team TBC", image: "assets/team-placeholder.svg" };
}

// Confirmed 2027 grid: the only change from 2026 is Haas — Rafael Camara replaces Esteban Ocon.
const GRID_2027 = {
  ocon: {
    id: "rafael_camara",
    name: "Rafael Camara",
    teamId: "haas",
    image: "assets/drivers/rafael_camara.webp",
  },
};

function seasonDrivers() {
  if (season !== 2027) return F1_DATA.drivers;
  return F1_DATA.drivers.map((driver) => GRID_2027[driver.id] || driver);
}

function driverRows() {
  const rows = seasonDrivers().map((driver) => ({
    ...driver,
    position: null,
    points: results ? null : 0,
    wins: results ? null : 0,
    teamIds: [driver.teamId],
    ...results?.drivers.find((item) => item.id === driver.id),
  }));
  return rows.sort(
    (a, b) => (a.position ?? Infinity) - (b.position ?? Infinity),
  );
}

function teamRows() {
  return F1_DATA.teams
    .map((team) => ({
      ...team,
      position: null,
      points: results ? null : 0,
      wins: results ? null : 0,
      ...results?.teams.find((item) => item.id === team.id),
    }))
    .sort((a, b) => (a.position ?? Infinity) - (b.position ?? Infinity));
}

function tableMarkup(type, rows, preview = false) {
  const driverTable = type === "drivers";
  return `<div class="table-scroll" tabindex="0" role="region" aria-label="${driverTable ? "Driver" : "Team"} standings table">
    <table class="${preview ? "" : "full-table"}">
      <caption hidden>${season} ${driverTable ? "driver" : "team"} standings</caption>
      <thead><tr><th scope="col">Pos</th><th scope="col">${driverTable ? "Driver" : "Team"}</th>${!preview && driverTable ? '<th scope="col">Teams represented</th>' : ""}${!preview ? '<th scope="col">Wins</th>' : ""}<th scope="col">Pts</th><th scope="col"><span class="sr-only">Favorite</span><span aria-hidden="true">★</span></th></tr></thead>
      <tbody>${rows
        .map(
          (row) => `<tr>
        <td class="position">${row.position ?? "—"}</td>
        <td><div class="identity ${driverTable ? "driver-identity" : "team-identity"}">${driverTable ? `<span class="driver-portrait">${imageMarkup(row.image, "")}</span>` : imageMarkup(row.image, "")}<strong>${escapeHTML(row.name)}</strong></div></td>
        ${
          !preview && driverTable
            ? `<td>${row.teamIds
                .map((id) => {
                  const team = teamIdentity(id);
                  return `<div class="identity team-identity">${imageMarkup(team.image, "")}<span>${escapeHTML(team.name)}</span></div>`;
                })
                .join("")}</td>`
            : ""
        }
        ${!preview ? `<td>${row.wins ?? "—"}</td>` : ""}<td>${row.points ?? "—"}</td><td>${window.F1Account.favoriteMarkup(type, row.id, row.name)}</td>
      </tr>`,
        )
        .join("")}</tbody>
    </table>
  </div>`;
}

function renderStandings() {
  byId("data-status").textContent = statusMessage;
  const drivers = driverRows();
  const teams = teamRows();
  if (isHome) {
    byId("standings-content").innerHTML = `<div class="standings-preview">${[
      "drivers",
      "teams",
    ]
      .map(
        (type) => `
      <div class="table-panel"><div class="table-heading"><h3>${type === "drivers" ? "Drivers" : "Teams"}</h3><span>Top 5</span></div>
      ${tableMarkup(type, (type === "drivers" ? drivers : teams).slice(0, 5), true)}
      <a class="table-footer" href="current-season.html?standings=${type}#standings">View all ${type === "drivers" ? "22 drivers" : "11 teams"}</a></div>`,
      )
      .join("")}</div>`;
    window.F1Account.syncButtons();
    return;
  }
  // Substitute drivers also appear in championship results. Their names and
  // photos are filled in here; anyone not listed keeps the placeholder label.
  const extraDriverInfo = {
    tsunoda: { name: "Yuki Tsunoda", image: "assets/drivers/tsunoda.webp" },
    ryo_hirakawa: {
      name: "Ryo Hirakawa",
      image: "assets/drivers/ryo_hirakawa.webp",
    },
    rafael_camara: {
      name: "Rafael Camara",
      image: "assets/drivers/rafael_camara.webp",
    },
  };
  const extras = (results?.drivers || [])
    .filter((row) => !F1_DATA.drivers.some((driver) => driver.id === row.id))
    .sort((a, b) => a.id.localeCompare(b.id))
    .map((row, index) => ({
      ...row,
      name:
        extraDriverInfo[row.id]?.name || `Additional driver ${pad(index + 1)}`,
      image:
        extraDriverInfo[row.id]?.image || "assets/driver-placeholder.svg",
    }))
    .sort((a, b) => a.position - b.position);
  byId("standings-content").innerHTML = `
    <div class="standings-switch" role="group" aria-label="Standings view">
      <button type="button" data-standings="drivers" aria-pressed="${standingsView === "drivers"}">Drivers <span>22</span></button>
      <button type="button" data-standings="teams" aria-pressed="${standingsView === "teams"}">Teams <span>11</span></button>
    </div>
    <div class="table-panel">${tableMarkup(standingsView, standingsView === "drivers" ? drivers : teams)}</div>
    ${standingsView === "drivers" && extras.length ? `<details class="additional-drivers"><summary>Additional season participants (${extras.length})</summary><p class="source-note">Substitute drivers also appear in championship results. Position numbers above retain the official ranking.</p><div class="table-panel">${tableMarkup("drivers", extras)}</div></details>` : ""}`;
  window.F1Account.syncButtons();
}

// Validate both responses before replacing the last successful pair of tables.
function validateRows(rows, kind) {
  if (
    !Array.isArray(rows) ||
    !rows.length ||
    rows.some(
      (row) =>
        !row ||
        typeof row.id !== "string" ||
        !row.id ||
        !Number.isInteger(row.position) ||
        row.position < 1 ||
        !Number.isFinite(row.points) ||
        !Number.isInteger(row.wins) ||
        row.wins < 0 ||
        (kind === "drivers" &&
          (!Array.isArray(row.teamIds) ||
            !row.teamIds.length ||
            row.teamIds.some((id) => typeof id !== "string" || !id))),
    ) ||
    new Set(rows.map((row) => row.id)).size !== rows.length ||
    new Set(rows.map((row) => row.position)).size !== rows.length
  )
    throw new Error("Invalid standings rows");
}

function savedStandings() {
  const bundled = season === F1_DATA.currentSeason ? F1_DATA.snapshot : null;
  try {
    const saved = JSON.parse(localStorage.getItem(storageKey));
    if (
      !saved ||
      saved.season !== season ||
      !Number.isInteger(saved.round) ||
      saved.round < 1 ||
      saved.round > races.length ||
      saved.round < (bundled?.round || 0) ||
      !Number.isFinite(Date.parse(saved.checked)) ||
      (bundled && Date.parse(saved.checked) < Date.parse(bundled.checked))
    )
      return bundled;
    validateRows(saved.drivers, "drivers");
    validateRows(saved.teams, "teams");
    return saved;
  } catch {
    return bundled;
  }
}

function standingsStatus(label) {
  const race = races.find((item) => item.round === results.round);
  // This is a publication hint, not a claim that a race has finished.
  const awaiting = races
    .filter(
      (item) =>
        item.round > results.round &&
        Date.now() > raceTimestamp(item) + 3 * 60 * 60 * 1000,
    )
    .at(-1);
  const checked = new Intl.DateTimeFormat("en-GB", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
    timeZoneName: "short",
  }).format(new Date(results.checked));
  return `${label} · Round ${results.round}${race ? ` (${race.name})` : ""} · Checked ${checked}${awaiting ? ` · Awaiting Round ${awaiting.round} results from Jolpica` : ""}`;
}

function parseStandings(payload, kind) {
  const list = payload?.MRData?.StandingsTable?.StandingsLists?.[0];
  const key = kind === "drivers" ? "DriverStandings" : "ConstructorStandings";
  if (!list) return null;
  if (
    Number(list.season) !== season ||
    !Number.isInteger(Number(list.round)) ||
    Number(list.round) < 1 ||
    Number(list.round) > races.length ||
    !Array.isArray(list[key]) ||
    !list[key].length
  ) {
    throw new Error("Unexpected standings response");
  }
  const rows = list[key].map((row) => ({
    id:
      kind === "drivers"
        ? row.Driver?.driverId
        : row.Constructor?.constructorId,
    position: Number(row.position),
    points: Number(row.points),
    wins: Number(row.wins),
    ...(kind === "drivers"
      ? { teamIds: (row.Constructors || []).map((team) => team.constructorId) }
      : {}),
  }));
  validateRows(rows, kind);
  return { round: Number(list.round), rows };
}

async function fetchStandings(kind, signal) {
  const endpoint =
    kind === "drivers" ? "driverStandings" : "constructorStandings";
  const response = await fetch(
    `https://api.jolpi.ca/ergast/f1/${season}/${endpoint}/?limit=100`,
    { signal, cache: "no-store" },
  );
  if (!response.ok)
    throw new Error(`Standings request failed: ${response.status}`);
  return parseStandings(await response.json(), kind);
}

async function refreshStandings() {
  if (isRefreshing || Date.now() - lastRefresh < 30000) return;
  // Do not request results for a season that has not reached its first race.
  if (Date.now() < raceTimestamp(races[0]) && !results) {
    statusMessage = "Season has not started · No championship positions yet";
    byId("data-status").textContent = statusMessage;
    return;
  }
  isRefreshing = true;
  lastRefresh = Date.now();
  const button = byId("refresh-button");
  button.disabled = true;
  button.textContent = "Checking…";
  byId("data-status").textContent = "Checking latest standings…";
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 12000);
  try {
    const [drivers, teams] = await Promise.all([
      fetchStandings("drivers", controller.signal),
      fetchStandings("teams", controller.signal),
    ]);
    if (!drivers || !teams) throw new Error("Results not published yet");
    if (
      drivers.round !== teams.round ||
      drivers.round < (results?.round || 0)
    ) {
      throw new Error("Results are not yet synchronized");
    }
    results = {
      season,
      checked: new Date().toISOString(),
      round: drivers.round,
      drivers: drivers.rows,
      teams: teams.rows,
    };
    try {
      localStorage.setItem(storageKey, JSON.stringify(results));
    } catch {
      // Disabled or full storage must not prevent a live update.
    }
    statusMessage = standingsStatus("Fetched from Jolpica");
    renderStandings();
  } catch (error) {
    statusMessage = results
      ? standingsStatus("Update unavailable — showing saved Jolpica results")
      : "Results unavailable · Placeholder grid only; no positions assigned";
    byId("data-status").textContent = statusMessage;
  } finally {
    clearTimeout(timeout);
    isRefreshing = false;
    button.textContent = "Refresh standings";
    // Brief cooldown also prevents repeated clicks from exhausting API limits.
    setTimeout(
      () => {
        button.disabled = false;
      },
      Math.max(0, 30000 - (Date.now() - lastRefresh)),
    );
  }
}

byId("refresh-button").addEventListener("click", refreshStandings);
byId("timezone").addEventListener("change", (event) => {
  timeZone =
    event.target.value === "local"
      ? Intl.DateTimeFormat().resolvedOptions().timeZone
      : "UTC";
  renderNextRace();
  renderCalendar();
});
byId("race-search").addEventListener("input", renderCalendar);
document.querySelectorAll("[data-filter]").forEach((button) => {
  button.addEventListener("click", () => {
    raceFilter = button.dataset.filter;
    document
      .querySelectorAll("[data-filter]")
      .forEach((item) =>
        item.setAttribute("aria-pressed", String(item === button)),
      );
    renderCalendar();
  });
});
byId("standings-content").addEventListener("click", (event) => {
  const button = event.target.closest("[data-standings]");
  if (!button) return;
  standingsView = button.dataset.standings;
  renderStandings();
  document.querySelector(`[data-standings="${standingsView}"]`).focus();
});

standingsView =
  new URLSearchParams(location.search).get("standings") === "teams"
    ? "teams"
    : "drivers";
renderNextRace();
renderCalendar();
renderStandings();
refreshStandings();

let displayedRace = nextRace();
setInterval(() => {
  const race = nextRace();
  if (race !== displayedRace) {
    displayedRace = race;
    renderNextRace();
    renderCalendar();
  } else if (race && byId("countdown"))
    byId("countdown").textContent = countdown(race);
}, 1000);
setInterval(
  () => {
    if (!document.hidden) refreshStandings();
  },
  5 * 60 * 1000,
);
document.addEventListener("visibilitychange", () => {
  if (!document.hidden && Date.now() - lastRefresh >= 5 * 60 * 1000)
    refreshStandings();
});
