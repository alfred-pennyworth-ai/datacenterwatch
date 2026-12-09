import { inflateRawSync } from "node:zlib";
import {
  recordAttempt,
  request,
  parseCSV,
  confidence,
  number,
  config,
  read,
  write,
} from "./lib.mjs";
import { stateCode } from "../assets/core.js";
export function unzipEntry(buffer, name) {
  // Read ZIP central directory so data descriptors are supported without dependencies.
  let eocd = buffer.length - 22;
  while (eocd >= 0 && buffer.readUInt32LE(eocd) !== 0x06054b50) eocd--;
  if (eocd < 0) throw Error("Invalid ZIP");
  let offset = buffer.readUInt32LE(eocd + 16);
  for (let i = 0; i < buffer.readUInt16LE(eocd + 10); i++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw Error("Invalid ZIP directory");
    const method = buffer.readUInt16LE(offset + 10),
      size = buffer.readUInt32LE(offset + 20);
    const nameLength = buffer.readUInt16LE(offset + 28),
      extra = buffer.readUInt16LE(offset + 30),
      comment = buffer.readUInt16LE(offset + 32);
    const filename = buffer
      .subarray(offset + 46, offset + 46 + nameLength)
      .toString();
    if (filename === name || filename.endsWith("/" + name)) {
      const local = buffer.readUInt32LE(offset + 42);
      if (local + 30 > buffer.length || buffer.readUInt32LE(local) !== 0x04034b50) throw Error("Invalid ZIP entry");
      const start =
        local +
        30 +
        buffer.readUInt16LE(local + 26) +
        buffer.readUInt16LE(local + 28);
      if (start + size > buffer.length) throw Error("Truncated ZIP entry");
      const content = buffer.subarray(start, start + size);
      if (![0, 8].includes(method)) throw Error("Unsupported ZIP compression");
      return (method === 8 ? inflateRawSync(content) : content).toString();
    }
    offset += 46 + nameLength + extra + comment;
  }
  throw Error(`ZIP missing ${name}`);
}
export async function fetchEpoch() {
  try {
    const csv = (await request(config.epochCsv)).text;
    const rows = parseCSV(csv).filter(
      (r) => confidence(r.Country).value === "United States",
    );
    if (!rows.length || !rows[0].Name || !("Address" in rows[0]))
      throw Error("Invalid or empty Epoch schema");
    let timelines = null,
      timelineFetchedAt = null;
    try {
      const zip = (await request(config.epochZip, { binary: true })).text;
      timelines = parseCSV(unzipEntry(zip, "data_center_timelines.csv"));
      if (!timelines.length || !("Data center" in timelines[0]) || !("Date" in timelines[0])) throw Error("Invalid timeline schema");
      timelineFetchedAt = new Date().toISOString();
    } catch (error) {
      timelines = null;
      console.warn("Epoch timelines unavailable:", error.message);
    }
    const previous = await read("epoch");
    const now = new Date().toISOString();
    const projects = rows.map((r) => {
      const id = confidence(r.Name).value;
      const dated = timelines
        ?.filter(
          (t) =>
            confidence(t["Data center"]).value === id && t.Date && t.Date <= now.slice(0, 10),
        )
        .sort((a, b) => a.Date.localeCompare(b.Date));
      const latest = dated?.at(-1);
      const old = previous?.projects.find((p) => p.id === id);
      const fields = Object.fromEntries(
        Object.entries(r)
          .map(([key, value]) => [key, confidence(value).confidence])
          .filter(([, value]) => value.length),
      );
      return {
        id,
        name: id,
        owner: confidence(r.Owner).value,
        users: confidence(r.Users).value,
        power: number(r["Current power (MW)"]),
        h100: number(r["Current H100 equivalents"]),
        capex: number(r["Current total capital cost (2025 USD billions)"]),
        address: confidence(r.Address).value,
        state: stateCode(
          confidence(r.Address).value.match(
            /\b([A-Z]{2})\b(?:\s+\d{5})?(?:,?\s*(?:USA|United States))?\s*$/,
          )?.[1],
        ),
        status: latest
          ? confidence(latest["Construction status"]).value || "unavailable"
          : timelines
            ? "unavailable"
            : old?.status || "unavailable",
        category: latest
          ? number(latest["Buildings operational"]) > 0 ||
            number(latest["Power (MW)"]) > 0
            ? "operating"
            : /construct|building|clearing/i.test(latest["Construction status"])
              ? "construction"
              : "unknown"
          : (!timelines ? old?.category : null) || "unknown",
        status_date: latest?.Date || (!timelines ? old?.status_date : null),
        confidence: fields,
        sources: [
          ...r["Selected Sources"].matchAll(/(https?:\/\/[^\s)\]]+)/g),
        ].map((m) => m[1]),
        calculations: confidence(r["Calculations sheet"]).value,
      };
    });
    await write("epoch", {
      fetched_at: now,
      timeline_fetched_at:
        timelineFetchedAt || previous?.timeline_fetched_at || null,
      timeline_warning: timelines
        ? null
        : "Timeline fetch failed; any previous status retained.",
      source: config.epochCsv,
      projects,
    });
    console.log(
      `Epoch OK: ${projects.length} US projects; timelines ${timelines ? timelines.length : "failed"}`,
    );
    await recordAttempt("epoch", true);
  } catch (error) {
    await recordAttempt("epoch", false, error);
    console.warn("Epoch failed; retaining previous file:", error.message);
  }
}
if (process.argv[1]?.endsWith("fetch-epoch.mjs")) await fetchEpoch();
