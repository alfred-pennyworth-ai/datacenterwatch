const loads = new Map();
export function load(name) {
  if (!loads.has(name)) loads.set(name, fetchData(name));
  return loads.get(name);
}
async function fetchData(name) {
  try {
    const response = await fetch(`data/${name}.json`);
    if (!response.ok) throw Error(response.status);
    return await response.json();
  } catch {
    return null;
  }
}
async function populateDates() {
  const [epoch, osm, checks, attempts, config] = await Promise.all(
    ["epoch", "osm", "source-checks", "refresh-status", "config"].map(load),
  );
  for (const [id, data] of [
    ["epoch", epoch],
    ["osm", osm],
  ]) {
    const node = document.getElementById(`${id}-date`);
    if (node)
      node.textContent = data?.fetched_at
        ? `Retrieved ${data.fetched_at.slice(0, 10)}.`
        : "Source unavailable; no successful retrieval.";
    if (node && attempts?.[id]?.ok === false)
      node.textContent += ` Source unavailable (last attempt ${attempts[id].attempted_at?.slice(0, 10) || "unknown"}).${data?.fetched_at ? " Previous successful data retained." : ""}`;
  }
  const checkNode = document.getElementById("checks-date");
  if (checkNode)
    checkNode.textContent = checks?.fetched_at
      ? `Source URLs last checked ${checks.fetched_at.slice(0, 10)}.`
      : "Source URL checks unavailable or incomplete.";
  const freshness = document.getElementById("freshness");
  if (freshness) freshness.textContent = `Epoch: ${epoch?.fetched_at?.slice(0, 10) || "Unavailable"} · OSM: ${osm?.fetched_at?.slice(0, 10) || "Unavailable"}`;
  for (const node of document.querySelectorAll("[data-project-count]"))
    node.textContent = Array.isArray(epoch?.projects) ? epoch.projects.length.toLocaleString() : "Unavailable";
  const footer = document.getElementById("fetch-dates");
  if (footer)
    footer.textContent = `Last successful retrieval — Epoch: ${epoch?.fetched_at?.slice(0, 10) || "unavailable"} · OSM: ${osm?.fetched_at?.slice(0, 10) || "unavailable"}`;
  const moratoriumDate = document.getElementById("moratorium-date");
  if (moratoriumDate && config?.moratoriumSeedRetrieved)
    moratoriumDate.textContent = `Seed retrieved ${config.moratoriumSeedRetrieved}.`;

}
if (typeof document !== "undefined") void populateDates();
