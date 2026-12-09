import test from "node:test";
import assert from "node:assert/strict";
import { readFile, readdir } from "node:fs/promises";
import {
  parseCSV,
  confidence,
  number,
  diff,
  moratoriumStatus,
  computeStatuses,
} from "../scripts/lib.mjs";
import {
  haversine,
  encodeCache,
  decodeCache,
  stateCode,
  sourceUrl,
} from "../assets/core.js";
const row = (overrides) => ({
  id: "a",
  action: "adopted",
  date: "2026-01-15",
  length: "six months",
  summary: "Pause",
  state: "Texas",
  jurisdiction: "Example County",
  ...overrides,
});
test("CSV handles quoted commas, multiline sources, escaped quotes and CRLF", () => {
  assert.deepEqual(
    parseCSV(
      'Name,Address,Source\r\n"A, B","123 Road","Line 1\nLine ""2"""\r\n',
    ),
    [{ Name: "A, B", Address: "123 Road", Source: 'Line 1\nLine "2"' }],
  );
  assert.deepEqual(parseCSV("\uFEFFName,Power\nA,0"), [
    { Name: "A", Power: "0" },
  ]);
  assert.throws(() => parseCSV('A\n"broken'), /Unclosed/);
});
test("confidence tags are stripped without losing their confidence metadata", () => {
  assert.deepEqual(confidence("Oracle #confident, OpenAI #likely"), {
    value: "Oracle, OpenAI",
    confidence: ["confident", "likely"],
  });
});
test("numeric estimates preserve zero, strip confidence and keep missing values unavailable", () => {
  assert.equal(number("0"), 0);
  assert.equal(number("12.5 #likely"), 12.5);
  assert.equal(number(""), null);
  assert.equal(number("not reported"), null);
});
test("moratorium dates, uncertainty and non-adoption actions", () => {
  assert.equal(moratoriumStatus(row({}), "2026-06-01"), "in_force");
  assert.equal(moratoriumStatus(row({}), "2026-07-15"), "expired");
  assert.equal(
    moratoriumStatus(row({ date: "2026-01" }), "2026-06-01"),
    "unknown",
  );
  assert.equal(
    moratoriumStatus(row({ reported_date: true }), "2026-06-01"),
    "unknown",
  );
  assert.equal(moratoriumStatus(row({ length: "up to 12 months" })), "unknown");
  assert.equal(moratoriumStatus(row({ length: "permanent" })), "in_force");
  assert.equal(moratoriumStatus(row({ action: "rejected" })), "rejected");
  for (const action of ["vote", "announced"])
    assert.equal(moratoriumStatus(row({ action })), "unknown");
  for (const action of ["lifted", "set"])
    assert.equal(moratoriumStatus(row({ action })), "expired");
  assert.equal(
    moratoriumStatus(row({ length: "— until Dec 31, 2026" }), "2026-12-08"),
    "in_force",
  );
  assert.equal(
    moratoriumStatus(row({ length: "to April 2027 until Apr 2027" })),
    "unknown",
  );
  assert.equal(
    moratoriumStatus(
      row({ date: "2026-01-31", length: "1 month" }),
      "2026-02-28",
    ),
    "expired",
  );
  assert.equal(
    moratoriumStatus(row({ date: "2027-01-15" }), "2026-12-08"),
    "unknown",
  );
});
test("later actions and court rulings supersede earlier pauses without erasing history", () => {
  const result = computeStatuses(
    [
      row({ length: "permanent" }),
      row({ id: "b", action: "set", date: "2026-02-01" }),
    ],
    "2026-12-08",
  );
  assert.equal(result.length, 2);
  assert.ok(result.every((r) => r.status === "expired"));
  const otherState = computeStatuses(
    [
      row({ length: "permanent" }),
      row({ id: "b", state: "Georgia", action: "lifted", date: "2026-02-01" }),
    ],
    "2026-12-08",
  );
  assert.equal(otherState[0].status, "in_force");
});
test("diff identifies additions, removals, estimate changes and OSM renames", () => {
  assert.deepEqual(
    diff(
      { a: { name: "A", power: 5 }, b: { name: "B" } },
      { a: { name: "A", power: 6 }, c: { name: "C" } },
      "epoch",
      ["power"],
    ),
    [
      {
        source: "epoch",
        kind: "changed",
        id: "a",
        name: "A",
        field: "power",
        before: 5,
        after: 6,
      },
      { source: "epoch", kind: "added", id: "c", name: "C" },
      { source: "epoch", kind: "removed", id: "b", name: "B" },
    ],
  );
  assert.equal(
    diff({ a: { name: "old" } }, { a: { name: "new" } }, "osm", ["name"])[0]
      .field,
    "name",
  );
  assert.deepEqual(
    diff(
      { a: { name: "A", power: null } },
      { a: { name: "A", power: null } },
      "epoch",
      ["power"],
    ),
    [],
  );
});
test("haversine has correct units, symmetry and zero distance", () => {
  const a = { lat: 0, lon: 0 },
    b = { lat: 0, lon: 1 };
  assert.equal(haversine(a, a), 0);
  assert.ok(Math.abs(haversine(a, b) - 111.195) < 0.01);
  assert.equal(haversine(a, b), haversine(b, a));
});
test("compact geocode cache preserves county, confidence of location and failed attempts", () => {
  const cache = {
    A: {
      lat: 30.1234567,
      lon: -100.25,
      county: "Example",
      fips: "12345",
      state: "TX",
      method: "census",
      precision: "address",
    },
    B: { method: "unavailable", precision: null, checked: "2026-12-08" },
  };
  const result = decodeCache(encodeCache(cache));
  assert.equal(result.A.lat, 30.12346);
  assert.equal(result.A.fips, "12345");
  assert.equal(result.B.checked, "2026-12-08");
  assert.equal(stateCode("Texas"), "TX");
  assert.equal(
    sourceUrl("/dc/example"),
    "https://datacentercensus.com/dc/example",
  );
});
test("all curated rows have sources, stable unique IDs, scope and parseable dates", async () => {
  const rows = JSON.parse(
    await readFile(new URL("../data/moratoriums.json", import.meta.url)),
  );
  assert.equal(rows.length, 95);
  assert.equal(new Set(rows.map((r) => r.id)).size, rows.length);
  for (const r of rows) {
    assert.ok(r.source_urls.length);
    assert.ok(["county", "state"].includes(r.level));
    assert.match(r.date, /^\d{4}-\d{2}(-\d{2})?$/);
    for (const url of r.source_urls)
      assert.equal(new URL(sourceUrl(url)).protocol, "https:");
  }
});
test("local assets and data links are relative and resolve under the Pages base path", async () => {
  for (const name of ["index.html", "about.html", "changes.html"]) {
    const html = await readFile(new URL(`../${name}`, import.meta.url), "utf8");
    assert.match(html, /og:site_name/);
    assert.match(html, /twitter:card/);
    for (const [, url] of html.matchAll(/(?:src|href)="([^"]+)"/g)) {
      assert.ok(!url.startsWith("/"), `${name}: ${url}`);
      if (!/^(https?:|#)/.test(url))
        assert.ok(
          new URL(
            url,
            "https://example.com/datacenterwatch/",
          ).pathname.startsWith("/datacenterwatch/"),
        );
    }
  }
  for (const file of await readdir(new URL("../assets", import.meta.url))) {
    if (!file.endsWith(".js")) continue;
    const js = await readFile(
      new URL(`../assets/${file}`, import.meta.url),
      "utf8",
    );
    assert.doesNotMatch(js, /fetch\(['"`]\//);
  }
});
