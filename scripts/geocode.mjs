import { read, write, request, sleep, config } from "./lib.mjs";
import { decodeCache, encodeCache, stateCode } from "../assets/core.js";
export async function geocode() {
  const epoch = await read("epoch");
  if (!epoch) {
    console.warn("Geocoding unavailable: no Epoch file");
    return;
  }
  const cache = decodeCache(await read("geocode-cache", {}));
  let matched = 0;
  for (const project of epoch.projects) {
    const address = project.address;
    if (!address) continue;
    if (
      cache[address]?.lat != null ||
      (cache[address]?.checked &&
        Date.now() - Date.parse(cache[address].checked) <
          config.geocodeRetryDays * 86400000)
    )
      continue;
    let location = null, transientFailure = false;
    try {
      const url = new URL(
        "https://geocoding.geo.census.gov/geocoder/geographies/onelineaddress",
      );
      url.search = new URLSearchParams({
        address,
        benchmark: "Public_AR_Current",
        vintage: "Current_Current",
        layers: "Counties",
        format: "json",
      });
      const json = JSON.parse((await request(url, { timeout: 20000 })).text);
      const match = json.result?.addressMatches?.[0];
      if (match) {
        const county = match.geographies?.Counties?.[0];
        location = {
          lat: match.coordinates.y,
          lon: match.coordinates.x,
          county: county?.NAME || "",
          fips: county?.GEOID || "",
          state: match.addressComponents?.state || project.state,
          method: "census",
          precision: "address",
        };
      }
    } catch (error) {
      transientFailure = true;
      console.warn(
        `Census geocoder failed for ${project.name}: ${error.message}`,
      );
    }
    await sleep(1100);
    if (!location) {
      try {
        const url = new URL("https://nominatim.openstreetmap.org/search");
        url.search = new URLSearchParams({
          format: "jsonv2",
          addressdetails: "1",
          countrycodes: "us",
          q: address,
          limit: "1",
        });
        const result = JSON.parse(
          (await request(url, { timeout: 15000 })).text,
        )[0];
        if (result)
          location = {
            lat: Number(result.lat),
            lon: Number(result.lon),
            county: result.address?.county || "",
            fips: "",
            state: project.state || stateCode(result.address?.state),
            method: "nominatim",
            precision: result.address?.house_number
              ? "address"
              : result.type === "postcode"
                ? "zip"
                : "city",
          };
      } catch (error) {
        transientFailure = true;
        console.warn(`Nominatim failed for ${project.name}: ${error.message}`);
      }
      await sleep(1100);
    }
    if (location && (!Number.isFinite(location.lat) || !Number.isFinite(location.lon) || Math.abs(location.lat) > 90 || Math.abs(location.lon) > 180)) location = null;
    if (!location && transientFailure) continue;
    cache[address] = location || {
      checked: new Date().toISOString().slice(0, 10),
      method: "unavailable",
      precision: null,
    };
    if (location) matched++;
    await write("geocode-cache", encodeCache(cache));
  }
  console.log(
    `Geocoding: ${Object.values(cache).filter((r) => r.lat != null).length} cached locations, ${matched} new; ${epoch.projects.filter((p) => !cache[p.address]?.lat).length} unmapped`,
  );
}
if (process.argv[1]?.endsWith("geocode.mjs")) await geocode();
