import { join } from "node:path";
import { writeFile, mkdir, cp, readFile, rm } from "node:fs/promises";
import { read, write, hash, diff, today, computeStatuses } from "./lib.mjs";
const deployEnv = process.env.DEPLOY_ENV || "preview";
if (!["preview", "prod"].includes(deployEnv)) throw Error("Invalid DEPLOY_ENV");
const feedback = process.env.FEEDBACK ?? (deployEnv === "preview" ? "1" : "0");
if (!["0", "1"].includes(feedback)) throw Error("Invalid FEEDBACK");
function validatedURL(value) {
  const url = new URL(value);
  if (!/^https?:$/.test(url.protocol) || /["<>]/.test(value) || url.search || url.hash || url.username || url.password) throw Error("Invalid deployment URL");
  return url.href.replace(/\/?$/, "/");
}
export const siteURL = validatedURL(process.env.SITE_URL || "https://alfred-pennyworth-ai.github.io/datacenterwatch/");
const prodURL = validatedURL(process.env.PROD_URL || "https://alfred-pennyworth-ai.github.io/datacenterwatch-prod/");
const outputDir = process.argv[2] || "_site";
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
const root = siteURL;
await writeFile(
  new URL("../data/changes.xml", import.meta.url),
  `<?xml version="1.0" encoding="UTF-8"?><rss version="2.0"><channel><title>Datacenterwatch weekly changes</title><link>${xml(root)}changes.html</link><description>Source dataset changes, not a complete record of construction.</description>${history.entries.map((e) => `<item><guid isPermaLink="false">${xml(e.id)}</guid><title>${xml(e.changes.map((c) => `${c.source}: ${c.kind} ${c.name}`).join("; "))}</title><link>${xml(root)}changes.html</link><pubDate>${new Date(e.date).toUTCString()}</pubDate><description>${xml(e.changes.map((c) => `${c.source}: ${c.kind} ${c.name}${c.field ? `; ${c.field}: ${c.before ?? "unavailable"} → ${c.after ?? "unavailable"}` : ""}`).join("; "))}</description></item>`).join("")}</channel></rss>`,
);
await rm(outputDir, { recursive: true, force: true });
await mkdir(outputDir, { recursive: true });
for (const file of ["404.html", "index.html", "about.html", "changes.html", ".nojekyll", "assets", "data"])
  await cp(file, `${outputDir}/${file}`, { recursive: true });
for (const file of ["index.html", "about.html", "changes.html", "404.html"]) {
  const html = await readFile(join(outputDir, file), "utf8");
  const head = [];
  if (deployEnv === "preview" || file === "404.html") head.push('<meta name="robots" content="noindex" />');
  if (file !== "404.html") head.push(`<link rel="canonical" href="${xml(deployEnv === "prod" ? siteURL : prodURL)}${file === "index.html" ? "" : file}" />`);
  if (process.env.GITHUB_SHA) head.push(`<meta name="build-commit" content="${process.env.GITHUB_SHA.slice(0, 12).replace(/[^a-zA-Z0-9]/g, "")}" />`);
  if (feedback === "1") head.push('<link rel="stylesheet" href="assets/feedback.css" />', '<script src="assets/feedback.js" data-repo="alfred-pennyworth-ai/datacenterwatch" defer></script>');
  if (!/<meta name="viewport"[^>]*>/.test(html)) throw Error(`Missing viewport anchor in ${file}`);
  await writeFile(join(outputDir, file), html.replaceAll("%%SITE_URL%%", () => xml(siteURL)).replace(/(<meta name="viewport"[^>]*>)/, (_, anchor) => `${anchor}\n    ${head.join("\n    ")}`));
}
const analyticsPath = join(outputDir, "assets/analytics.js");
await writeFile(analyticsPath, (await readFile(analyticsPath, "utf8")).replaceAll("%%DEPLOY_ENV%%", deployEnv));
if (feedback === "0") for (const file of ["feedback.js", "feedback.css"]) await rm(join(outputDir, "assets", file), {force: true});
const host = new URL(siteURL).hostname;
if (deployEnv === "prod" && !host.endsWith(".github.io")) await writeFile(join(outputDir, "CNAME"), `${host}\n`);

await rm(`${outputDir}/data/state.json`, { force: true });
console.log(`Built static site: ${rows.length} curated actions; ${history.entries.length} history batches`);
