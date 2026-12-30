"use strict";
const fs = require("node:fs"),
  path = require("node:path"),
  { scan, teams } = require("./columns.cjs");
const dataset = "https://huggingface.co/datasets/EliF77/brawlstars-ranked";
const levels = ["", "BRONZE", "SILVER", "GOLD", "DIAMOND", "MYTHIC", "LEGENDARY", "MASTERS", "PRO"];
const slug = (s) =>
  s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
function check(ok, msg) {
  if (!ok) throw Error(msg);
}
function date(s) {
  check(/^\d{8}T\d{6}\.\d{3}Z$/.test(s), "time");
  const d = s.slice(0, 4) + "-" + s.slice(4, 6) + "-" + s.slice(6, 8);
  check(new Date(d).toISOString().startsWith(d), "date");
  return d;
}
function winner(record, tier) {
  if (tier <= 4) return record === "T1" ? 1 : record === "T2" ? 2 : 0;
  let a = 0,
    b = 0;
  for (const item of record.split("-")) {
    if (a === 2 || b === 2) return 0;
    if (item === "T1") a++;
    else if (item === "T2") b++;
    else if (item !== "D") return 0;
  }
  return a === 2 ? 1 : b === 2 ? 2 : 0;
}
function aggregate(meta, revision) {
  const s = meta.season,
    all = s.num_matches,
    size = meta.export.parquet_bytes;
  check(/^[a-f0-9]{40}$/.test(revision) && /^season\d{1,4}$/.test(s.season_label), "revision");
  check(
    meta.quality.ok === true &&
      meta.quality.results.some((x) => x.name === "no_duplicates" && x.severity === "ok"),
    "duplicate checks",
  );
  check(
    Number.isSafeInteger(all) &&
      all > 0 &&
      all <= 40000000 &&
      all === meta.export.rows &&
      Number.isSafeInteger(size) &&
      size > 8 &&
      size < 3e9,
    "rows",
  );
  const start = date(s.start_time),
    end = date(s.end_time);
  check(
    start <= end &&
      Date.parse(end) - Date.parse(start) < 40 * 86400000 &&
      Date.parse(end) <= Date.now() + 86400000,
    "dates",
  );
  const roster = [...s.unique_brawlers].sort();
  check(
    roster.length <= 256 &&
      roster.length > 5 &&
      roster.every((n) => typeof n === "string" && /^[A-Z0-9 .&'!_+-]{1,48}$/.test(n)),
    "roster",
  );
  const codes = new Map(roster.map((n, i) => [n, i]));
  check(codes.size === roster.length, "duplicate brawler");
  const tables = new Map(),
    results = new Map();
  let scanned = 0,
    used = 0;
  function visit(data) {
    const bs = teams.map((t) => data[t + "_name"]),
      es = teams.map((t) => data[t + "_elo"]);
    for (let i = 0; i < data.mode.length; i++) {
      scanned++;
      const mode = data.mode[i],
        map = data.map[i],
        r = data.record[i];
      let tier = Math.ceil(es[0][i] / 3);
      if (!es.every((c) => c[i] >= 1 && c[i] <= 22 && Math.ceil(c[i] / 3) === tier)) continue;
      const category = tier <= 4 ? "bo1" : "bo3",
        key = category + r;
      if (!results.has(key)) results.set(key, winner(r, tier));
      const won = results.get(key);
      if (!won) continue;
      const values = bs.map((c) => codes.get(c[i]));
      check(!values.includes(undefined), "unknown fighter");
      if (new Set(values).size !== 6) continue;
      const league = levels[tier],
        id = mode + "|" + league + "|" + map;
      if (!tables.has(id)) {
        check(
          /^[a-zA-Z0-9]{1,45}$/.test(mode) &&
            s.modes.includes(mode) &&
            s.maps.includes(map) &&
            slug(map) &&
            map.length <= 90,
          "scope",
        );
        tables.set(id, { league, map, mode, series: 0, rows: new Map() });
      }
      const bucket = tables.get(id);
      used++;
      bucket.series++;
      for (let side = 0; side < 2; side++) {
        const t = values.slice(side * 3, side * 3 + 3).sort((a, b) => a - b);
        const code = t[0] * 65536 + t[1] * 256 + t[2];
        // One safe integer holds both counts. Limit enforced by maximum source rows.
        bucket.rows.set(code, (bucket.rows.get(code) || 0) + 100000000 + Number(side + 1 === won));
      }
    }
  }
  function finish() {
    check(scanned === all && used > 0, "partial snapshot");
    const files = new Map();
    const base = { format: 1, revision, season: Number(s.season_label.slice(6)), start, end };
    const slices = [];
    for (const { league, map, mode, series, rows } of tables.values()) {
      let n = 0,
        w = 0;
      const trios = [];
      for (const [id, v] of rows) {
        const count = Math.floor(v / 100000000),
          wins = v % 100000000;
        check(wins <= count && count <= series, "bucket");
        n += count;
        w += wins;
        if (count >= 30) trios.push([id, wins, count]);
      }
      check(n === 2 * series && w === series, "totals");
      trios.sort((a, b) => a[0] - b[0]);
      const file = "v1/" + mode + "/" + league + "/" + slug(map) + ".json";
      check(!files.has(file), "slug collision");
      const info = { ...base, mode, map, league, series };
      files.set(file, JSON.stringify({ ...info, roster, trios }));
      slices.push({ mode, map, league, series, qualified: trios.length, file });
    }
    files.set("manifest.json", JSON.stringify({ ...base, all, used, slices }));
    return files;
  }
  return { visit, finish };
}
async function get(url, start, len, size) {
  for (let retry = 0; retry < 3; retry++) {
    try {
      const r = await fetch(url, {
        headers: len ? { Range: "bytes=" + start + "-" + (start + len - 1) } : {},
        signal: AbortSignal.timeout(30000),
      });
      if (r.status === 429) throw Error("quota");
      check(
        len
          ? r.status === 206 &&
              r.headers.get("content-range") ===
                "bytes " + start + "-" + (start + len - 1) + "/" + size
          : r.status === 200,
        "source " + r.status,
      );
      const bytes = Buffer.from(await r.arrayBuffer());
      check(len ? bytes.length === len : bytes.length <= 2000000, "incomplete response");
      return len ? bytes : JSON.parse(bytes.toString("utf8"));
    } catch (e) {
      if (e.message === "quota" || retry === 2) throw e;
      await new Promise((r) => setTimeout(r, 2000 * (1 + retry)));
    }
  }
}
async function main() {
  const { sha } = await get("https://huggingface.co/api/datasets/EliF77/brawlstars-ranked");
  check(/^[a-f0-9]{40}$/.test(sha), "bad revision");
  const meta = await get(dataset + "/raw/" + sha + "/metadata.json");
  const result = aggregate(meta, sha);
  const src =
    dataset + "/resolve/" + sha + "/data/season=" + meta.season.season_label + "/data.parquet";
  const size = meta.export.parquet_bytes;
  await scan(
    (at, len) => {
      check(
        Number.isSafeInteger(at) &&
          Number.isSafeInteger(len) &&
          at >= 0 &&
          len > 0 &&
          at + len <= size,
        "bad range",
      );
      return get(src, at, len, size);
    },
    size,
    meta.export.rows,
    result.visit,
  );
  const files = result.finish(),
    summary = JSON.parse(files.get("manifest.json"));
  const out = path.join(__dirname, "site");
  check(!fs.existsSync(out), "Site output directory must be new");
  for (const [key, body] of files) {
    const file = path.join(out, key);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, body);
  }
  for (const f of ["index.html", "NOTICE.txt"])
    fs.copyFileSync(path.join(__dirname, f), path.join(out, f));
  console.log(
    JSON.stringify({
      season: summary.season,
      end: summary.end,
      source: summary.all,
      series: summary.used,
      groups: summary.slices.length,
      qualified: summary.slices.reduce((a, x) => a + x.qualified, 0),
    }),
  );
}
if (require.main === module)
  main().catch((e) => {
    console.error("Incomplete dataset, keeping previous deployment.", e.name);
    process.exitCode = 1;
  });
module.exports = { winner, aggregate };
