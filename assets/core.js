export const states = Object.fromEntries(
  "AL:Alabama|AK:Alaska|AZ:Arizona|AR:Arkansas|CA:California|CO:Colorado|CT:Connecticut|DE:Delaware|DC:District of Columbia|FL:Florida|GA:Georgia|HI:Hawaii|ID:Idaho|IL:Illinois|IN:Indiana|IA:Iowa|KS:Kansas|KY:Kentucky|LA:Louisiana|ME:Maine|MD:Maryland|MA:Massachusetts|MI:Michigan|MN:Minnesota|MS:Mississippi|MO:Missouri|MT:Montana|NE:Nebraska|NV:Nevada|NH:New Hampshire|NJ:New Jersey|NM:New Mexico|NY:New York|NC:North Carolina|ND:North Dakota|OH:Ohio|OK:Oklahoma|OR:Oregon|PA:Pennsylvania|RI:Rhode Island|SC:South Carolina|SD:South Dakota|TN:Tennessee|TX:Texas|UT:Utah|VT:Vermont|VA:Virginia|WA:Washington|WV:West Virginia|WI:Wisconsin|WY:Wyoming"
    .split("|")
    .map((s) => s.split(":")),
);
export function haversine(a, b) {
  const rad = (n) => (n * Math.PI) / 180;
  const dlat = rad(b.lat - a.lat),
    dlon = rad(b.lon - a.lon);
  const h =
    Math.sin(dlat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dlon / 2) ** 2;
  return 6371.0088 * 2 * Math.asin(Math.sqrt(Math.min(1, h)));
}
export function stateCode(value = "") {
  value = String(value ?? "").trim().toLowerCase();
  return (
    Object.keys(states).find(
      (k) => k.toLowerCase() === value || states[k].toLowerCase() === value.toLowerCase(),
    ) || ""
  );
}
export function sourceUrl(url) {
  return new URL(url, "https://datacentercensus.com").href;
}
// Compact committed cache: field names are declared once, values remain lossless except
// coordinates rounded to five decimals (~1 metre), far below geocoder uncertainty.
export const cacheFields = [
  "lat",
  "lon",
  "county",
  "fips",
  "state",
  "method",
  "precision",
  "checked",
];
export function decodeCache(cache = {}) {
  if (!cache?.fields) return cache || {};
  return Object.fromEntries(
    Object.entries(cache.locations).map(([address, values]) => [
      address,
      Object.fromEntries(cache.fields.map((field, i) => [field, values[i]])),
    ]),
  );
}
export function encodeCache(cache) {
  return {
    fields: cacheFields,
    locations: Object.fromEntries(
      Object.entries(cache).map(([address, row]) => {
        const values = cacheFields.map((field) =>
          ["lat", "lon"].includes(field) && row[field] != null
            ? Number(row[field].toFixed(5))
            : (row[field] ?? null),
        );
        while (values.at(-1) == null) values.pop();
        return [address, values];
      }),
    ),
  };
}
