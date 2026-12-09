import {
  haversine,
  states,
  stateCode,
  sourceUrl,
  decodeCache,
} from "./core.js";
import { load } from "./dates.js";
const $ = (selector) => document.querySelector(selector);
const escape = (value) =>
  String(value ?? "").replace(
    /[&<>"']/g,
    (c) =>
      ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[
        c
      ],
  );
const link = (url, label) => {
  try {
    const u = new URL(url);
    return ["https:", "http:"].includes(u.protocol)
      ? `<a href="${escape(u.href)}" target="_blank" rel="noopener noreferrer">${escape(label)}</a>`
      : "";
  } catch {
    return "";
  }
};
const format = (value, digits = 0) =>
  value == null
    ? "Unavailable"
    : Number(value).toLocaleString(undefined, {
        maximumFractionDigits: digits,
      });
const params = new URLSearchParams(location.search);
for (const [code, name] of Object.entries(states))
  $("#state").add(new Option(name, code));
$("#state").value = stateCode(params.get("state") || "");
$("#search").value = params.get("q") || "";
$("#osm-toggle").checked = params.get("layer") === "osm";
const [epoch, osm, packedCache, pauses, curated, checks, attempts] = await Promise.all(
  [
    "epoch",
    "osm",
    "geocode-cache",
    "moratorium-status",
    "moratoriums",
    "source-checks",
    "refresh-status",
  ].map(load),
);
const cache = decodeCache(packedCache || {});
const projects = (epoch?.projects || []).map((p) => ({
  ...p,
  location: cache?.[p.address] || null,
  county: cache?.[p.address]?.county || "",
  state: cache?.[p.address]?.state || p.state,
}));
const centers = osm?.centers || [];
const actions =
  pauses?.rows || (curated || []).map((r) => ({ ...r, status: "unknown" }));
const active = actions.filter((r) => r.status === "in_force");
$("#epoch-count").textContent = epoch ? projects.length : "Unavailable";
$("#osm-count").textContent = osm
  ? centers.length.toLocaleString()
  : "Unavailable";
$("#pause-count").textContent = pauses
  ? new Set(active.map((r) => `${r.state}/${r.jurisdiction}`)).size
  : "Unavailable";
$("#data-status").textContent = [
  (attempts?.epoch?.ok === false || !epoch) && `Epoch source unavailable (last attempt ${attempts?.epoch?.attempted_at?.slice(0, 10) || "unavailable"}); last good data ${epoch?.fetched_at?.slice(0, 10) || "unavailable"}.`,
  (attempts?.osm?.ok === false || !osm) && `OSM layer unavailable (last attempt ${attempts?.osm?.attempted_at?.slice(0, 10) || "unavailable"}); last good data ${osm?.fetched_at?.slice(0, 10) || "unavailable"}.`,
  !curated && "Curated actions unavailable.",
  !pauses && "Computed statuses unavailable.",
  epoch?.timeline_warning,
  pauses && `Moratorium status computed ${pauses.computed_at}.`,
  "Data retrieval dates appear in the footer.",
]
  .filter(Boolean)
  .join(" ");
// Resolve shared chart tokens once for Leaflet's Canvas presentation options.
const chartStyle = getComputedStyle(document.documentElement);
const series = { operating: 1, construction: 5, unknown: 6, osm: 7 };
const markerStyle = (category) => {
  const number = series[category] || series.unknown;
  const color = chartStyle.getPropertyValue(`--ds-chart-${number}`).trim();
  return { color, fillColor: color, className: `ds-series-${number}` };
};
let map, epochLayer, osmLayer, originMarker;
if (window.L) {
  map = L.map("map", { preferCanvas: true }).setView([39.5, -98.3], 4);
  L.tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
    maxZoom: 19,
    attribution:
      '© <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
  }).addTo(map);
  epochLayer = L.layerGroup().addTo(map);
  osmLayer = L.layerGroup().addTo(map);
  map.on("zoomend moveend", drawOSM);
} else
  $("#map").textContent =
    "Map library unavailable. Projects and nearby results remain available below.";
let sort = { field: "power", direction: -1 };
function filteredProjects() {
  const state = $("#state").value,
    query = $("#search").value.trim().toLowerCase();
  return projects.filter(
    (p) =>
      (!state || p.state === state) &&
      (!query ||
        [p.name, p.owner, p.users, p.address, p.county]
          .join(" ")
          .toLowerCase()
          .includes(query)),
  );
}
function selectedActions() {
  return actions.filter(
    (r) => !$("#state").value || stateCode(r.state) === $("#state").value,
  );
}
function drawOSM() {
  if (!map || !osmLayer) return;
  osmLayer.clearLayers();
  if (!$("#osm-toggle").checked) return;
  const state = $("#state").value;
  const query = $("#search").value.trim().toLowerCase();
  const bounds = map.getBounds(),
    zoom = map.getZoom(),
    groups = new Map();
  for (const p of centers) {
    if (
      !Number.isFinite(p.lat) ||
      !Number.isFinite(p.lon) ||
      !bounds.contains([p.lat, p.lon])
    )
      continue;
    if (state && stateCode(p.address?.["addr:state"]) !== state) continue;
    if (
      query &&
      ![p.name, p.operator, ...Object.values(p.address || {})]
        .join(" ")
        .toLowerCase()
        .includes(query)
    )
      continue;
    const projected = map.project([p.lat, p.lon], zoom);
    const key =
      zoom < 9
        ? `${Math.floor(projected.x / 35)}:${Math.floor(projected.y / 35)}`
        : p.id;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key).push(p);
  }
  for (const group of groups.values()) {
    const p = group[0],
      lat = group.reduce((n, c) => n + c.lat, 0) / group.length,
      lon = group.reduce((n, c) => n + c.lon, 0) / group.length;
    const popup =
      group.length > 1
        ? `${group.length} OSM facilities. Zoom in to inspect individual elements.`
        : `<strong>${escape(p.name || "Unnamed OSM data center")}</strong><br>${escape(p.operator)}<br>${escape(Object.values(p.address || {}).join(", "))}<br>${link(`https://www.openstreetmap.org/${p.id}`, "OpenStreetMap record")}${p.website ? "<br>" + link(p.website, "Website") : ""}`;
    L.circleMarker([lat, lon], {
      radius: group.length > 1 ? Math.min(14, 5 + Math.log2(group.length)) : 3,
      ...markerStyle("osm"),
      weight: 1,
      fillOpacity: 0.65,
    })
      .bindPopup(popup)
      .addTo(osmLayer);
  }
}
function render() {
  const filtered = filteredProjects().sort((a, b) => {
    const x = a[sort.field],
      y = b[sort.field];
    if (x == null && y == null) return 0;
    if (x == null) return 1;
    if (y == null) return -1;
    return (
      (typeof x === "number" ? x - y : String(x).localeCompare(String(y))) *
      sort.direction
    );
  });
  $("#project-total").textContent = `${filtered.length} shown`;
  $("#projects tbody").innerHTML = filtered.length
    ? filtered
        .map(
          (p) =>
            `<tr><td class="name">${escape(p.name)}<details><summary class="small">Construction &amp; confidence</summary><p class="small">${escape(p.status)}${p.status_date ? ` (${escape(p.status_date)})` : ""}</p><p class="small">${escape(
              Object.entries(p.confidence || {})
                .map(([k, v]) => `${k}: ${v.join(", ")}`)
                .join("; ") || "No confidence tags provided.",
            )}</p></details></td><td>${escape(p.owner || "Unavailable")}</td><td>${escape(p.users || "Unavailable")}</td><td>${format(p.power, 1)}</td><td>${format(p.h100)}</td><td>${format(p.capex, 2)}</td><td class="address">${escape(p.address || "Unavailable")}<br><span class="small">${escape(states[p.state] || "State unavailable")} · ${p.location?.lat != null ? `${escape(p.location.method)} / ${escape(p.location.precision)}` : "location not mapped"}</span></td><td>${escape(p.county || "Unavailable")}</td><td>${(p.sources || []).map((u, i) => link(u, `Source ${i + 1}`)).join("<br>")}${p.calculations ? "<br>" + link(p.calculations, "Calculations") : ""}</td></tr>`,
        )
        .join("")
    : '<tr><td colspan="9">No matching projects, or source unavailable.</td></tr>';
  const rows = selectedActions().filter(
    (r) =>
      !$("#moratorium-status").value ||
      r.status === $("#moratorium-status").value,
  );
  $("#moratorium-total").textContent =
    `${rows.length} actions · via Data Center Census`;
  $("#moratoriums tbody").innerHTML = rows.length
    ? rows
        .map((r) => {
          const records = r.source_urls.map(
            (u) => checks?.urls?.[sourceUrl(u)],
          );
          const failed =
            records.length && records.some((c) => c?.ok === false);
          return `<tr><td class="name">${escape(r.jurisdiction)}<br><span class="small">${escape(r.state)} · ${escape(r.level)}</span></td><td>${escape(r.action)}<br>${escape(r.date)}${r.reported_date ? "<br><small>Reported date</small>" : ""}</td><td>${escape(r.length)}</td><td><span class="badge ${r.status}">${escape(r.status.replace("_", " "))}</span></td><td class="summary">${escape(r.summary)}<br>${r.source_urls.map((u, i) => link(sourceUrl(u), `Source ${i + 1}`)).join(" · ")}${
            failed
              ? `<p class="warning small">source link unverified — checked ${escape(
                  records
                    .filter((c) => c?.ok === false)
                    .map((c) => c.checked_at.slice(0, 10))
                    .sort()
                    .at(-1),
                )}</p>`
              : ""
          }</td></tr>`;
        })
        .join("")
    : '<tr><td colspan="5">No matching actions.</td></tr>';
  $("#active-pauses").innerHTML =
    selectedActions()
      .filter((r) => r.status === "in_force")
      .map(
        (r) =>
          `<li><strong>${escape(r.jurisdiction)}</strong><br>${escape(r.state)} · ${escape(r.length)}</li>`,
      )
      .join("") ||
    "<li>No inferred active actions in this selection. Unknown actions may still apply.</li>";
  if (map) {
    epochLayer.clearLayers();
    for (const p of filtered)
      if (p.location?.lat != null) {
        L.circleMarker([p.location.lat, p.location.lon], {
          radius:
            p.power == null
              ? 5
              : Math.max(4, Math.min(30, Math.sqrt(p.power) * 0.6)),
          ...markerStyle(p.category),
          fillOpacity: 0.65,
          weight: 2,
        })
          .bindPopup(
            `<strong>${escape(p.name)}</strong><br>${escape(p.owner)}<br>${format(p.power, 1)} MW · Epoch estimate<br>${escape(p.status)}<br>${escape(p.location.precision)} location · ${escape(p.county)}<br>${p.sources?.[0] ? link(p.sources[0], "Original source") : "Source unavailable"}`,
          )
          .addTo(epochLayer);
      }
    drawOSM();
  }
  const url = new URL(location.href);
  for (const [key, value] of [
    ["state", $("#state").value],
    ["q", $("#search").value],
    ["layer", $("#osm-toggle").checked ? "osm" : ""],
  ]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history.replaceState(null, "", url);
}
for (const id of ["state", "osm-toggle", "moratorium-status"])
  $(`#${id}`).addEventListener("change", () => {
    render();
    if (id === "state" && map) {
      const points = filteredProjects()
        .filter((p) => p.location?.lat != null)
        .map((p) => [p.location.lat, p.location.lon]);
      if (points.length)
        map.fitBounds(points, { maxZoom: 8, padding: [20, 20] });
    }
  });
let searchTimer;
$("#search").addEventListener("input", () => {
  clearTimeout(searchTimer);
  searchTimer = setTimeout(render, 250);
});
for (const button of document.querySelectorAll("[data-sort]"))
  button.addEventListener("click", () => {
    const field = button.dataset.sort;
    sort = { field, direction: sort.field === field ? -sort.direction : 1 };
    for (const th of document.querySelectorAll("#projects th"))
      th.removeAttribute("aria-sort");
    button.parentElement.setAttribute(
      "aria-sort",
      sort.direction === 1 ? "ascending" : "descending",
    );
    render();
  });
render();
// At most one geocoder request at a time and at least 1.1 seconds between starts.
let origin = null,
  busy = false,
  lastRequest = 0;
const locationCache = new Map();
async function nominatim(path, parameters) {
  const key = JSON.stringify([path, parameters]);
  if (locationCache.has(key)) return locationCache.get(key);
  const wait = Math.max(0, 1100 - (Date.now() - lastRequest));
  if (wait) await new Promise((resolve) => setTimeout(resolve, wait));
  lastRequest = Date.now();
  const url = new URL(`https://nominatim.openstreetmap.org/${path}`);
  url.search = new URLSearchParams({
    format: "jsonv2",
    addressdetails: "1",
    ...parameters,
  });
  const response = await fetch(url, { signal: AbortSignal.timeout(15000) });
  if (!response.ok)
    throw Error(`Location service returned HTTP ${response.status}`);
  const result = await response.json();
  if (!result || typeof result !== "object" || result.error) throw Error("Invalid location response");
  locationCache.set(key, result);
  return result;
}
function showNearby() {
  if (!origin) return;
  const radius = Number($("#radius").value) * 1.609344;
  const nearby = [
    ...projects
      .filter((p) => p.location?.lat != null)
      .map((p) => ({ name: p.name, source: "Epoch AI", ...p.location })),
    ...centers
      .filter((p) => Number.isFinite(p.lat) && Number.isFinite(p.lon))
      .map((p) => ({
        ...p,
        name: p.name || "Unnamed data center",
        source: "OpenStreetMap",
      })),
  ]
    .map((p) => ({ ...p, distance: haversine(origin, p) }))
    .filter((p) => p.distance <= radius)
    .sort((a, b) => a.distance - b.distance);
  const normalize = (s) =>
    s
      .toLowerCase()
      .replace(/\b(county|parish|borough|municipality)\b/g, "")
      .replace(/[^a-z0-9]/g, "");
  const local = active.filter(
    (r) =>
      stateCode(r.state) === origin.state &&
      (r.level === "state" ||
        (origin.county &&
          normalize(r.jurisdiction) === normalize(origin.county))),
  );
  $("#near-results").innerHTML =
    `<p><strong>${escape(origin.label || "Your location")}</strong> · ${nearby.length} mapped records within ${$("#radius").value} miles. Datasets may overlap.</p>${nearby.length ? `<ul>${nearby.map((p) => `<li>${escape(p.name)} <span class="small">${p.source} · ${(p.distance / 1.609344).toFixed(1)} mi / ${p.distance.toFixed(1)} km</span></li>`).join("")}</ul>` : "<p>No mapped records within this radius. Coverage is incomplete.</p>"}<h3>Matching state / county pauses</h3>${!origin.state ? "<p>State and county unavailable; local restrictions could not be matched.</p>" : local.length ? `<ul>${local.map((r) => `<li>${escape(r.jurisdiction)}: ${escape(r.summary)} ${link(sourceUrl(r.source_urls[0]), "Source")}</li>`).join("")}</ul>` : "<p>No inferred active action matches the returned state/county. Unknown actions and local restrictions may still apply.</p>"}${origin.state && !origin.county ? "<p>County unavailable; only statewide actions were checked.</p>" : ""}`;
  if (map) {
    originMarker?.remove();
    originMarker = L.marker([origin.lat, origin.lon])
      .addTo(map)
      .bindPopup("Search location");
    map.setView([origin.lat, origin.lon], 9);
  }
}
async function locate(task) {
  if (busy) return;
  busy = true;
  $("#near-submit").disabled = $("#locate").disabled = true;
  $("#near-status").textContent = "Finding your location…";
  try {
    const point = await task();
    if (!Number.isFinite(point.lat) || !Number.isFinite(point.lon) || Math.abs(point.lat) > 90 || Math.abs(point.lon) > 180) throw Error("Invalid coordinates");
    origin = point;
    showNearby();
    $("#near-status").textContent =
      "Distances are straight-line estimates. Location © OpenStreetMap contributors.";
  } catch (error) {
    $("#near-status").textContent = `Location unavailable: ${error.message}`;
  } finally {
    busy = false;
    $("#near-submit").disabled = $("#locate").disabled = false;
  }
}
let submitTimer;
$("#near-form").addEventListener("submit", (event) => {
  event.preventDefault();
  clearTimeout(submitTimer);
  submitTimer = setTimeout(
    () =>
      locate(async () => {
        const query = $("#near-query").value.trim();
        const coordinates = query.match(/^([+-]?\d+(?:\.\d+)?)\s*,\s*([+-]?\d+(?:\.\d+)?)$/);
        if (coordinates) return { lat: Number(coordinates[1]), lon: Number(coordinates[2]), state: "", county: "", label: query };
        const results = await nominatim("search", {
          countrycodes: "us",
          limit: "1",
          q: $("#near-query").value.trim(),
        });
        const r = results[0];
        if (!r) throw Error("No US location found. Try a fuller address.");
        return {
          lat: Number(r.lat),
          lon: Number(r.lon),
          state: stateCode(r.address?.state),
          county: r.address?.county || "",
          label: r.display_name,
        };
      }),
    350,
  );
});
$("#locate").addEventListener("click", () =>
  locate(async () => {
    if (!navigator.geolocation)
      throw Error("Geolocation is not supported. Enter an address.");
    const position = await new Promise((resolve, reject) =>
      navigator.geolocation.getCurrentPosition(resolve, reject, {
        timeout: 15000,
        maximumAge: 60000,
      }),
    );
    const point = {
      lat: position.coords.latitude,
      lon: position.coords.longitude,
      state: "",
      county: "",
      label: "Browser location",
    };
    try {
      const r = await nominatim("reverse", {
        lat: point.lat,
        lon: point.lon,
        zoom: "10",
      });
      if (r.address?.country_code === "us") {
        point.state = stateCode(r.address.state);
        point.county = r.address.county || "";
      }
    } catch {
      point.label += " (county lookup unavailable)";
    }
    return point;
  }),
);
$("#radius").addEventListener("change", showNearby);
