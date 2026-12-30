// Minimal Parquet reader restricted to this dataset's flat, dictionary-coded
// Zstandard columns. Fail the run on an unfamiliar physical layout.
"use strict";
function parse(b, o = 0) {
  let p = o;
  let depth = 0;
  function varint() {
    let n = 0;
    for (let k = 1; k < 1e21; k *= 128) {
      let v = b[p++];
      if (v === undefined) throw Error("eof");
      n += k * (v & 127);
      if (v < 128) return n;
    }
    throw Error("invalid");
  }
  function val(t) {
    if (t <= 2) return t === 1;
    if (t === 3) return b[p++];
    if (t <= 6) {
      let v = varint();
      return v % 2 === 1 ? -(v + 1) / 2 : v / 2;
    }
    if (t === 7) {
      p += 8;
      return b.readDoubleLE(p - 8);
    }
    if (t === 8) {
      let l = varint();
      p += l;
      if (p > b.length) throw Error("size");
      return b.subarray(p - l, p);
    }
    if (t === 9 || t === 10) {
      if (++depth > 10) throw Error("list");
      let x = b[p++],
        k = x >> 4;
      if (k === 15) k = varint();
      if (k > 20000) throw Error("array");
      const a = Array.from({ length: k }, () => val(x & 15));
      depth--;
      return a;
    }
    if (t === 12) {
      if (++depth > 10) throw Error("nested");
      let f = 0,
        s = {};
      while (p < b.length) {
        let x = b[p++];
        if (!x) {
          depth--;
          return s;
        }
        f = x >> 4 ? f + (x >> 4) : val(4);
        s[f] = val(x & 15);
      }
      throw Error("end");
    }
    throw Error("type " + t);
  }
  return { v: val(12), p };
}

const cols = (g) => Object.fromEntries(g[1].map((c) => [String(c[3][3][0]), c[3]]));
const pos = (c) => c[11] ?? c[9];

const unpack = require("node:zlib").zstdDecompressSync;
function readColumn(data, o, c, n) {
  let len = 0,
    dict = [],
    out = Array(n);
  function check(ok, key) {
    if (!ok) throw Error(String(c[3][0]) + " " + key);
  }
  check(c[4] === 6 && c[5] === n && [2, 6].includes(c[1]), "header");
  const end = o + c[7];
  while (o < end) {
    const { v: h, p } = parse(data, o);
    const b = unpack(data.subarray(p, p + h[3]), { maxOutputLength: 8388608 });
    o = p + h[3];
    check(b.length === h[2], "page");
    if (h[1] === 2) {
      check(h[7][1] <= 65536, "dict");
      let i = 0;
      for (let j = 0; j < h[7][1]; j++) {
        if (c[1] === 6) {
          let l = b.readUInt32LE(i);
          i += 4;
          dict.push(b.toString("utf8", i, i + l));
          i += l;
        } else {
          dict.push(Number(b.readBigInt64LE(i)));
          i += 8;
        }
      }
      check(i === b.length, "dictionary");
    } else {
      check(
        h[5][1] > 0 && h[5][1] <= n && h[1] === 0 && h[5][2] === 8 && !h[5][5]?.[3],
        "encoding",
      );
      let i = 0;
      function u() {
        let x = 0,
          m = 1;
        while (i < b.length) {
          let byte = b[i++];
          x += m * (byte & 127);
          if (byte < 128) return x;
          m *= 128;
        }
        throw Error("varint");
      }
      function rle(width, count, levels) {
        let j = 0;
        while (j < count) {
          let header = u(),
            size = header >>> 1;
          check(size && size < count + 9 && width > 0 && width <= 16, "width " + width);
          if (header & 1) {
            let bits = 0,
              left = 0;
            for (let k = 0; k < size * 8; k++) {
              while (left < width) {
                check(i < b.length, "block");
                bits |= b[i++] << left;
                left += 8;
              }
              let idx = bits & ((1 << width) - 1);
              bits >>>= width;
              left -= width;
              if (j++ < count) {
                if (levels) check(idx === 1, "null");
                else {
                  check(idx < dict.length, "index");
                  out[len++] = dict[idx];
                }
              }
            }
          } else {
            let nb = Math.ceil(width / 8),
              idx = b.readUIntLE(i, nb);
            i += nb;
            if (levels) check(idx === 1, "missing");
            else {
              check(idx < dict.length, "run");
              out.fill(dict[idx], len, len + size);
              len += size;
            }
            j += size;
          }
        }
      }
      let nPage = h[5][1];
      let def = b.readUInt32LE(0);
      i = 4;
      rle(1, nPage, true);
      check(i === def + 4, "levels " + def);
      let w = b[i++];
      if (w === 0 && dict.length === 1) {
        out.fill(dict[0], len, len + nPage);
        len += nPage;
        i = b.length;
      } else rle(w, nPage, false);
      check(i === b.length, "payload");
    }
  }
  check(end === o && n === len, "size");
  return out;
}
async function getCols(g, names, range) {
  let cc = cols(g),
    fst = cc[names[0]],
    last = cc[names.at(-1)];
  let length = pos(last) + last[7] - pos(fst);
  if (length <= 0 || length > 2000000 || names.reduce((l, k) => l + cc[k][7], 0) !== length)
    throw Error("chunk too big");
  const data = await range(pos(fst), length);
  return Object.fromEntries(
    names.map((name) => [name, readColumn(data, pos(cc[name]) - pos(fst), cc[name], g[3])]),
  );
}
const teams = ["t1_b0", "t1_b1", "t1_b2", "t2_b0", "t2_b1", "t2_b2"];
const parts = [["mode", "map", "record"], ...teams.map((t) => [t + "_name", t + "_elo"])];

async function scan(range, size, rows, visit) {
  const tail = await range(size - 8, 8);
  const len = tail.readUInt32LE(0);
  if (len < 8 || len > 4000000 || tail.subarray(4).toString() !== "PAR1")
    throw Error("Parquet footer");
  const footer = await range(size - 8 - len, len);
  const { v: meta, p } = parse(footer);
  if (p !== len || meta[3] !== rows || meta[4].reduce((s, g) => s + g[3], 0) !== rows)
    throw Error("Parquet size");
  for (const g of meta[4]) {
    if (g[3] <= 0 || g[3] > 300000) throw Error("row group size");
    const data = {};
    for (let i = 0; i < parts.length; i += 4) {
      await Promise.all(
        parts
          .slice(i, i + 4)
          .map(async (names) => Object.assign(data, await getCols(g, names, range))),
      );
    }
    visit(data);
  }
}
module.exports = { scan, teams };
