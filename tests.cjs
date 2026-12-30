"use strict";
const { winner, aggregate } = require("./ranked.cjs");
const { teams } = require("./columns.cjs");
const assert = require("node:assert/strict"),
  test = require("node:test");
test("Bo1, Bo3, empates, séries indefinidas e placares inválidos", () => {
  assert.equal(winner("T2", 4), 2);
  assert.equal(winner("T1-T2-T1", 5), 1);
  assert.equal(winner("T2-D-T1-T2", 6), 2);
  for (const r of ["T1", "D", "T1-T2", "T1-T2-D", "T1-T1-T2", "unknown", "T2--T2"])
    assert.equal(winner(r, 5), 0);
  assert.equal(winner("T2-T2", 4), 0);
});
const roster = ["A", "B", "C", "D", "E", "F"];
const meta = {
  season: {
    unique_brawlers: roster,
    season_label: "season50",
    start_time: "20250101T000000.000Z",
    end_time: "20250102T000000.000Z",
    num_matches: 33,
    modes: ["test"],
    maps: ["Map test"],
  },
  export: { rows: 33, parquet_bytes: 12000 },
  quality: { ok: true, results: [{ name: "no_duplicates", severity: "ok" }] },
};
const sha = "d".repeat(40);
test("ordem e troca de lado, divisão da liga, exclusão de espelho, série sem fim e elo misto", () => {
  const agg = aggregate(meta, sha);
  for (let i = 0; i < 33; i++) {
    let d = {
      map: ["Map test"],
      mode: ["test"],
      record: [i === 31 ? "T1" : i === 20 ? "T2-T2" : "T1-T1"],
    };
    for (const [j, k] of teams.entries()) {
      d[k + "_name"] = [roster[i === 30 ? 0 : i === 20 ? (j + 3) % 6 : i === 29 ? 5 - j : j]];
      d[k + "_elo"] = [i === 32 && j === 0 ? 16 : 13 + (j % 3)];
    }
    agg.visit(d);
  }
  const data = JSON.parse(agg.finish().get("v1/test/MYTHIC/map-test.json"));
  assert.equal(data.series, 30);
  assert.deepEqual(data.trios, [
    [258, 29, 30],
    [197637, 1, 30],
  ]);
});
test("não publica uma leitura parcial ou sem garantia de deduplicação", () => {
  assert.throws(() => aggregate(meta, sha).finish());
  assert.throws(() => aggregate({ ...meta, quality: { ok: false } }, sha));
  assert.throws(() => aggregate({ ...meta, quality: { ok: true, results: [] } }, sha));
});
