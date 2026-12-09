import { recordAttempt, request, config, write } from "./lib.mjs";
const query =
  '[out:json][timeout:180];area["ISO3166-1"="US"][admin_level=2]->.us;nwr["telecom"="data_center"](area.us);out center tags;';
export async function fetchOSM() {
  try {
    const response = await request(config.overpass, {
      method: "POST",
      timeout: 240000,
      headers: { "Content-Type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({ data: query }),
    });
    const json = JSON.parse(response.text);
    if (json.remark || !Array.isArray(json.elements) || !json.elements.length)
      throw Error(json.remark || "Empty or invalid Overpass response");
    const elements = json.elements.map((e) => ({
      id: `${e.type}/${e.id}`,
      type: e.type,
      osm_id: e.id,
      lat: e.lat ?? e.center?.lat,
      lon: e.lon ?? e.center?.lon,
      name: e.tags?.name || "",
      operator: e.tags?.operator || "",
      start_date: e.tags?.start_date || "",
      website: e.tags?.website || "",
      address: Object.fromEntries(
        Object.entries(e.tags || {}).filter(([k]) => k.startsWith("addr:")),
      ),
    }));
    const centers = elements.filter((p) =>
      Number.isFinite(p.lat) && Number.isFinite(p.lon) &&
      Math.abs(p.lat) <= 90 && Math.abs(p.lon) <= 180);
    const dropped = elements.length - centers.length;
    if (dropped) console.warn(`OSM: dropped ${dropped} elements with invalid or missing coordinates`);
    if (!centers.length) throw Error("No valid OSM coordinates");
    await write("osm", {
      fetched_at: new Date().toISOString(),
      source: config.overpass,
      centers,
    });
    console.log(`OSM OK: ${centers.length} elements`);
    await recordAttempt("osm", true);
  } catch (error) {
    await recordAttempt("osm", false, error);
    console.warn("OSM failed; retaining previous file:", error.message);
  }
}
if (process.argv[1]?.endsWith("fetch-osm.mjs")) await fetchOSM();
