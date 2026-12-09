import { read, write, request, sleep, config } from "./lib.mjs";
import { sourceUrl } from "../assets/core.js";
export async function checkSources() {
  const rows = await read("moratoriums", []),
    checks = await read("source-checks", { urls: {} });
  const urls = [...new Set(rows.flatMap((r) => r.source_urls).map(sourceUrl))];
  let ok = 0;
  for (const url of urls) {
    let result;
    try {
      try {
        await request(url, { method: "HEAD", timeout: config.sourceTimeoutMs });
      } catch (error) {
        if (/429|Retry-After/.test(error.message)) throw error;
        await sleep(1100);
        await request(url, { timeout: config.sourceTimeoutMs, statusOnly: true, headers: { Range: "bytes=0-0" } });
      }
      result = { ok: true, checked_at: new Date().toISOString() };
      ok++;
    } catch (error) {
      result = {
        ok: false,
        checked_at: new Date().toISOString(),
        error: error.message,
      };
    }
    checks.urls[url] = result;
    await write("source-checks", checks);
    await sleep(1100);
  }
  checks.fetched_at = new Date().toISOString();
  await write("source-checks", checks);
  console.log(
    `Source checks: ${ok}/${urls.length} OK; failures retained and flagged`,
  );
}
if (process.argv[1]?.endsWith("check-sources.mjs")) await checkSources();
