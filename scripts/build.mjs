import { writeFile, mkdir, cp, readFile, rm } from "node:fs/promises";
import { read, write, hash, diff, today, computeStatuses } from "./lib.mjs";
const rows = await read("moratoriums", []);
if (rows.some((r) => !r.source_urls?.length))
  throw Error("Every moratorium needs a source");
await write("moratorium-status", {
  computed_at: today(),
  rows: computeStatuses(rows),
});
const epoch = await read("epoch"),
  osm = await read("osm"),
  old = await read("state", {});
const history = await read("changes", { tracking_since: today(), entries: [] });
const current = {
  epoch: epoch
    ? Object.fromEntries(
        epoch.projects.map((p) => [
          p.id,
          { name: p.name, power: p.power, h100: p.h100, status: p.status },
        ]),
      )
    : null,
  osm: osm
    ? Object.fromEntries(osm.centers.map((p) => [p.id, { name: p.name }]))
    : null,
  moratoriums: Object.fromEntries(
    rows.map((r) => [r.id, { name: `${r.jurisdiction}, ${r.state}` }]),
  ),
};
for (const [source, snapshot] of Object.entries(current)) {
  if (!snapshot) continue; // A failed source never becomes an empty snapshot.
  const changes = old[source]
    ? diff(
        old[source].rows,
        snapshot,
        source,
        source === "epoch"
          ? ["power", "h100", "status"]
          : source === "osm"
            ? ["name"]
            : [],
      ).filter((c) => source !== "moratoriums" || c.kind === "added")
    : [
        {
          source,
          kind: "baseline",
          name: `Tracking ${source} since ${today()}`,
        },
      ];
  if (changes.length)
    history.entries.unshift({
      id: `${today()}-${source}-${hash(snapshot).slice(0, 12)}`,
      date: new Date().toISOString(),
      changes,
    });
  old[source] = { hash: hash(snapshot), rows: snapshot };
}
await write("changes", history);
await write("state", old);
const xml = (s) =>
  String(s).replace(
    /[<>&"']/g,
    (c) =>
      ({
        "<": "&lt;",
        ">": "&gt;",
        "&": "&amp;",
        '"': "&quot;",
        "'": "&apos;",
      })[c],
  );
export const siteURL = process.env.SITE_URL || "https://alfred-pennyworth-ai.github.io/datacenterwatch/";
const parsedRoot = new URL(siteURL);
if (!['https:', 'http:'].includes(parsedRoot.protocol) || parsedRoot.search || parsedRoot.hash)
  throw Error("SITE_URL must be an HTTP(S) site base URL");
const root = parsedRoot.href.replace(/\/?$/, '/');
await writeFile(
  new URL("../data/changes.xml", import.meta.url),
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Datacenterwatch weekly changes</title><link>${xml(root)}changes.html</link><description>Source dataset changes, not a complete record of construction.</description>${history.entries.map((e) => `<item><guid isPermaLink="false">${xml(e.id)}</guid><title>${xml(e.changes.map((c) => `${c.source}: ${c.kind} ${c.name}`).join("; "))}</title><link>${xml(root)}changes.html</link><pubDate>${new Date(e.date).toUTCString()}</pubDate><description>${xml(e.changes.map((c) => `${c.source}: ${c.kind} ${c.name}${c.field ? `; ${c.field}: ${c.before ?? "unavailable"} → ${c.after ?? "unavailable"}` : ""}`).join("; "))}</description></item>`).join("")}</channel></rss>`,
);
await rm("_site", { recursive: true, force: true });
await mkdir("_site", { recursive: true });
for (const file of [
  "404.html",
  "index.html",
  "about.html",
  "changes.html",
  ".nojekyll",
  "CNAME",
  "assets",
  "data",
])
  {
    try { await cp(file, `_site/${file}`, { recursive: true }); }
    catch (error) { if (file !== 'CNAME' || error.code !== 'ENOENT') throw error; }
    if (file.endsWith('.html')) {
      const html = await readFile(`_site/${file}`, 'utf8');
      await writeFile(`_site/${file}`, html.replaceAll('%%SITE_URL%%', xml(root)));
    }
  }
await rm("_site/data/state.json", { force: true });
console.log(
  `Built static site: ${rows.length} curated actions; ${history.entries.length} history batches`,
);
