import { readFile, writeFile, rename } from "node:fs/promises";
import { createHash } from "node:crypto";
export const config = JSON.parse(
  await readFile(new URL("../data/config.json", import.meta.url)),
);
export const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
export const today = () => new Date().toISOString().slice(0, 10);
export async function read(name, fallback = null) {
  try {
    return JSON.parse(
      await readFile(new URL(`../data/${name}.json`, import.meta.url), "utf8"),
    );
  } catch (e) {
    if (e.code === "ENOENT") return fallback;
    throw e;
  }
}
export async function write(name, value) {
  const path = new URL(`../data/${name}.json`, import.meta.url);
  await writeFile(new URL(path.href + ".tmp"), JSON.stringify(value));
  await rename(new URL(path.href + ".tmp"), path);
}
export async function request(url, options = {}, retries = 1) {
  for (let attempt = 0; ; attempt++) {
    try {
      const response = await fetch(url, {
        ...options,
        headers: { "User-Agent": config.userAgent, ...options.headers },
        signal: AbortSignal.timeout(options.timeout || 45000),
      });
      if (!response.ok) {
        if (
          (response.status === 429 || response.status >= 500) &&
          attempt < retries
        ) {
          const after = response.headers.get("retry-after")?.trim();
          const delay = after
            ? /^\d+$/.test(after)
              ? Number(after) * 1000
              : Date.parse(after) - Date.now()
            : 3000 * (attempt + 1);
          await response.body?.cancel();
          // Do not retry sooner than requested; abandon overly long waits this run.
          if (delay > 60000)
            throw Error(
              `HTTP ${response.status}; Retry-After exceeds run budget`,
            );
          await sleep(Math.min(60000, Math.max(1000, Number.isFinite(delay) ? delay : 3000)));
          continue;
        }
        await response.body?.cancel();
        throw Error(`HTTP ${response.status}`);
      }
      if (options.statusOnly) {
        await response.body?.cancel();
        return { status: response.status };
      }
      // Consume within the timeout, including large Overpass responses.
      return {
        text: options.binary
          ? Buffer.from(await response.arrayBuffer())
          : await response.text(),
        status: response.status,
      };
    } catch (error) {
      if (attempt >= retries || /HTTP/.test(error.message)) throw error;
      await sleep(3000 * (attempt + 1));
    }
  }
}
export async function recordAttempt(source, ok, error = null) {
  const status = await read('refresh-status', {});
  status[source] = { ok, attempted_at: new Date().toISOString(), error: error?.message || null };
  await write('refresh-status', status);
}
export function parseCSV(text) {
  const rows = [];
  let row = [],
    field = "",
    quoted = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === '"') {
      if (quoted && text[i + 1] === '"') {
        field += '"';
        i++;
      } else quoted = !quoted;
    } else if (!quoted && (c === "," || c === "\n" || c === "\r")) {
      row.push(field);
      field = "";
      if (c !== ",") {
        if (c === "\r" && text[i + 1] === "\n") i++;
        if (row.some(Boolean)) rows.push(row);
        row = [];
      }
    } else field += c;
  }
  if (quoted) throw Error("Unclosed CSV quote");
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  const headers = rows.shift()?.map((h) => h.replace(/^\uFEFF/, "")) || [];
  if (rows.some((values) => values.length !== headers.length)) throw Error("Invalid CSV row width");
  return rows.map((values) =>
    Object.fromEntries(headers.map((h, i) => [h, values[i] || ""])),
  );
}
export function confidence(value = "") {
  return {
    value: value.replace(/(?:^|\s)#[a-zA-Z][\w-]*/g, "").trim(),
    confidence: [...value.matchAll(/(?:^|\s)#([a-zA-Z][\w-]*)/g)].map((m) => m[1]),
  };
}
export function number(value = "") {
  const clean = confidence(value).value;
  return clean !== "" && Number.isFinite(Number(clean)) ? Number(clean) : null;
}
export const hash = (value) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export function diff(previous, current, source, fields) {
  const changes = [];
  for (const [id, row] of Object.entries(current)) {
    if (!previous[id])
      changes.push({ source, kind: "added", id, name: row.name });
    else
      for (const field of fields)
        if (
          JSON.stringify(previous[id][field]) !== JSON.stringify(row[field])
        ) {
          changes.push({
            source,
            kind: "changed",
            id,
            name: row.name,
            field,
            before: previous[id][field] ?? null,
            after: row[field] ?? null,
          });
        }
  }
  for (const [id, row] of Object.entries(previous))
    if (!current[id])
      changes.push({ source, kind: "removed", id, name: row.name });
  return changes;
}
const words = {
  one: 1,
  two: 2,
  four: 4,
  six: 6,
  eight: 8,
  nine: 9,
  ten: 10,
  twelve: 12,
  fifteen: 15,
};
export function moratoriumStatus(row, asOf = today()) {
  if (row.action === "rejected") return "rejected";
  if (["lifted", "set"].includes(row.action)) return "expired";
  if (!["adopted", "extended"].includes(row.action) || row.date > asOf)
    return "unknown";
  if (/invalid/i.test(row.summary)) return "unknown";
  if (row.length === "permanent") return "in_force";
  let end;
  const explicit = row.length.match(/until ([A-Z][a-z]+) (\d{1,2}), (\d{4})/);
  if (explicit)
    end = new Date(`${explicit[1]} ${explicit[2]}, ${explicit[3]} UTC`);
  else {
    // Month-only end dates, reported adoption dates and qualified durations are not exact.
    if (
      /until|up to|about|additional|if adopted/i.test(row.length) ||
      row.date.length !== 10 ||
      row.reported_date
    )
      return "unknown";
    const duration = row.length.replace(
      /\b(one|two|four|six|eight|nine|ten|twelve|fifteen)\b/g,
      (w) => words[w],
    );
    const parts = [...duration.matchAll(/(\d+) (days?|months?|years?)/g)];
    if (!parts.length) return "unknown";
    end = new Date(row.date + "T00:00:00Z");
    for (const [, n, unit] of parts) {
      if (unit.startsWith("day")) end.setUTCDate(end.getUTCDate() + Number(n));
      else {
        const day = end.getUTCDate();
        end.setUTCDate(1);
        end.setUTCMonth(
          end.getUTCMonth() + Number(n) * (unit.startsWith("year") ? 12 : 1),
        );
        const last = new Date(
          Date.UTC(end.getUTCFullYear(), end.getUTCMonth() + 1, 0),
        ).getUTCDate();
        end.setUTCDate(Math.min(day, last));
      }
    }
  }
  return end.toISOString().slice(0, 10) <= asOf ? "expired" : "in_force";
}
export function computeStatuses(rows, asOf = today()) {
  return rows.map((row) => {
    let status = moratoriumStatus(row, asOf);
    // Later adopted, extended, lifted or court-set-aside actions supersede historical pauses.
    const superseded = rows.some(
      (other) =>
        other.id !== row.id &&
        other.state === row.state &&
        other.jurisdiction === row.jurisdiction &&
        other.date <= asOf &&
        other.date >= row.date &&
        (["lifted", "set"].includes(other.action) ||
          (["adopted", "extended"].includes(other.action) &&
            ["in_force", "expired"].includes(moratoriumStatus(other, asOf)))) &&
        (other.date > row.date || other.action === "set"),
    );
    if (superseded && status === "in_force") status = "expired";
    return { ...row, status };
  });
}
