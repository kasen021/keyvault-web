const pw = (x, c) => (c === 1 ? Math.floor(x / 2) : x * x - 64);
const W = pw(18, 1);
const WB = pw(8, 1);
const OUT = W * WB;
const GOLDEN = pw(5311154618, 1) >>> 0;
const PREFIX = pw(34, 1);
const R3 = pw(6, 1);
const NSAC = pw(20, 1);
const BITS = pw(64, 1);
const HALFW = BigInt(pw(128, 1));
const LO = pw(32, 1);
const SH = pw(16, 1);
const MASKLO = 2 ** LO - 1;
const LANES = pw(32, 1);
const PCT = pw(36, 1);
const SPAN = BigInt(pw(18, 1));
const COORD = pw(12, 1);
const WINDOW = BigInt(pw(960, 1));
const KEEP = BigInt(pw(1000000, 1));
const CHUNK_BYTES = pw(144, 1) - pw(12, 1);
const CHUNKS = pw(140, 1);
const FILE = pw(176, 1);
const TRIES = pw(512, 1);
const ANCHOR = pw(114, 1);
const FLIP = PREFIX;
const P1 = pw(2, 1);
const P3 = pw(6, 1);
const P4 = pw(8, 1);
const P6 = pw(12, 1);
const P7 = pw(14, 1);
const AT_CK = pw(16, 1);
const AT_TWA = AT_CK + OUT;
const AT_TWB = AT_TWA + pw(16, 1);
const AT_PT = AT_TWB + pw(16, 1);
const AT_FIRST = AT_PT + COORD;
const AT_DR = AT_FIRST + COORD;
const AT_BORN = AT_DR + pw(16, 1);
const U64B = pw(16, 1);
const ROT_ODD = [14, 22, 18, 10, 26, 6, 30, 2, 34].map(x => pw(x, 1));
const ROT_EVEN = [38, 46, 42, 50, 54, 58, 62, 44, 40].map(x => pw(x, 1));
const M32 = 0xFFFFFFFFn;
const M64 = (1n << 64n) - 1n;
const M128 = (1n << 128n) - 1n;
const HOME = { x: (GOLDEN >>> LO) & 0xFFFF, y: GOLDEN & MASKLO & 0xFFFF, z: (GOLDEN >>> SH) & 0xFFFF };

const lo32 = b => Number(b & M32);
const mul = (a, b) => Math.imul(a, b) >>> 0;
const add = (a, b) => (a + b) >>> 0;
const rotl = (x, n) => { n %= BITS; return n === 0 ? x >>> 0 : ((x << n) | (x >>> (BITS - n))) >>> 0; };
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const put32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const le64 = (b, o) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]); return v; };
const put64 = (b, o, v) => { for (let i = 0; i < 8; i++) b[o + i] = Number((v >> BigInt(8 * i)) & 0xFFn); };
const eq = (a, b) => { if (a.length !== b.length) return false; for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false; return true; };

const i144 = v => ({ hi: v >> HALFW, lo: v & M64, ex: new Uint16Array(LANES) });
const addSeed = (a, s) => {
  s = s >>> 0;
  const n = a.lo + BigInt(s);
  if (n > M64) a.hi += 1n;
  a.lo = n & M64;
  const k = (s >>> LO) % LANES;
  a.ex[k] = (a.ex[k] + (s & MASKLO)) & 0xffff;
};
const toU32 = a => {
  let v = add(lo32(a.lo), lo32(a.hi));
  for (let i = 0; i < LANES; i++) v = mul(add(v, a.ex[i]), GOLDEN >>> (i % SH));
  return v;
};

function words(d) {
  const o = new Uint32Array(W);
  for (let i = 0; i < W; i++) o[i] = le32(d, i * WB);
  return o;
}

function corner(d, k) {
  const o = COORD * k;
  const s = BigInt(SH);
  return [(BigInt(d[o]) << s) | BigInt(d[o + 1]), (BigInt(d[o + 2]) << s) | BigInt(d[o + 3]), (BigInt(d[o + 4]) << s) | BigInt(d[o + 5])];
}

export function shoelace(d) {
  const n = Math.floor(OUT / COORD);
  let ax = 0n, ay = 0n, az = 0n;
  for (let i = 0; i < n; i++) {
    const [x1, y1, z1] = corner(d, i);
    const [x2, y2, z2] = corner(d, (i + 1) % n);
    ax += y1 * z2 - z1 * y2;
    ay += z1 * x2 - x1 * z2;
    az += x1 * y2 - y1 * x2;
  }
  const acc = i144(ax);
  addSeed(acc, lo32(ay >> BigInt(BITS)));
  addSeed(acc, lo32(az));
  const sq = (ax * ax + ay * ay + az * az) & M128;
  return (BigInt(toU32(acc)) + sq / BigInt(WB)) & M128;
}

const shoelaceValid = d => shoelace(d) > 0n;
export const nsacClass = d => Number(shoelace(d) % BigInt(NSAC));

function deltarateSeed(d) {
  const w = words(d);
  let odd = 0n, even = 0n;
  for (let i = 0; i < W; i++) { if (i % 2 === 1) odd += BigInt(w[i]); else even += BigInt(w[i]); }
  return odd >= even ? odd - even : even - odd;
}

export function meanData(d, ts) {
  const dr = deltarateSeed(d);
  const a = i144(dr);
  addSeed(a, lo32(ts));
  addSeed(a, lo32(ts >> BigInt(BITS)));
  addSeed(a, GOLDEN);
  addSeed(a, lo32(dr >> BigInt(BITS)));
  return (BigInt(toU32(a)) + (dr ^ ts)) & M64;
}

export function pointOf(d) {
  return { x: (d[0] << 8) | d[1], y: (d[2] << 8) | d[3], z: (d[4] << 8) | d[5] };
}

function pointBytes(p) {
  return [p.x >> 8, p.x & 255, p.y >> 8, p.y & 255, p.z >> 8, p.z & 255];
}

function pointFrom(b, o) {
  return { x: (b[o] << 8) | b[o + 1], y: (b[o + 2] << 8) | b[o + 3], z: (b[o + 4] << 8) | b[o + 5] };
}

function rotFor(i, phase) {
  const seed = ((GOLDEN + i) * WB) % WB;
  const wide = (GOLDEN + i * WB) % W;
  return i % 2 === 1 ? ROT_ODD[(i + phase + seed + wide) % W] : ROT_EVEN[(i + phase + seed + wide) % W];
}

function tweakOf(avg, pt, salt) {
  const a = i144(avg);
  addSeed(a, lo32(avg >> BigInt(BITS)));
  addSeed(a, (((pt.x << LO) | pt.y) >>> 0));
  addSeed(a, mul(pt.z, GOLDEN));
  addSeed(a, salt);
  const u = toU32(a);
  const hi = BigInt(u);
  const lo = BigInt(add(u, salt));
  return (((hi << BigInt(BITS)) | lo) * BigInt(GOLDEN)) & M64;
}

function anchorStep(ck, phase, ts, twa, twb) {
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const slot = i % WB;
    const space = WB - slot;
    let v = ck[i];
    for (let s = 0; s < space; s++) v = rotl(v, add(rot, s) % BITS);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const r3 = add(add(R3, lo32(ts) % Number(SPAN)), 1);
    const a = ck[(i + P1) % W], b = ck[(i + P4) % W], c = ck[(i + P7) % W];
    ck[i] = (rotl(v, r2) ^ add(a, rotl(b, r2)) ^ rotl(rotl(rotl(c, r2), r3), r3) ^ mul(lo32(ts), GOLDEN) ^ add(lo32(twa), lo32(twb)) ^ mul(i, PREFIX)) >>> 0;
  }
}

function fresh(first, firstDr, born) {
  const ck = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const a = i144((BigInt(first.x) << BigInt(LO)) | BigInt(first.y));
    addSeed(a, mul(first.z, i + 1));
    addSeed(a, GOLDEN >>> (i % SH));
    addSeed(a, mul(lo32(born), i + 1));
    addSeed(a, (lo32(firstDr) ^ lo32(firstDr >> BigInt(BITS))) >>> 0);
    ck[i] = (mul(toU32(a), GOLDEN) ^ add(i, PREFIX)) >>> 0;
  }
  const anchor = new Uint32Array(W);
  for (let j = 0; j < W; j++) anchor[j] = (mul(ck[j], GOLDEN) ^ lo32(born) ^ mul(j, PREFIX)) >>> 0;
  return {
    ck, anchor,
    twa: tweakOf(firstDr, first, PREFIX),
    twb: tweakOf(firstDr, first, R3),
    position: 0n, timestamp: born, inTx: 0n,
    book: [], pt: first, first, firstDr, born, lock: 0n,
  };
}

function retweak(st) {
  let sum = 0n;
  for (const d of st.book) sum += d.dr;
  const n = st.book.length === 0 ? 1n : BigInt(st.book.length);
  const avg = (sum / n) & M64;
  st.twa = tweakOf(avg, st.pt, PREFIX);
  st.twb = tweakOf(avg, st.pt, R3);
}

export function directTo(st, to, ts0) {
  const ts = BigInt(ts0);
  if (!shoelaceValid(to)) return false;
  let at = st.book.length;
  for (let i = 0; i < st.book.length; i++) {
    if (eq(st.book[i].to, to)) { at = i; break; }
  }
  if (at < st.book.length) {
    const e = st.book[at];
    e.hits = (e.hits + 1) >>> 0;
    e.ts = ts;
    st.pt = e.pt;
    return true;
  }
  const d = { to: Uint8Array.from(to), pt: pointOf(to), sl: shoelace(to), dr: deltarateSeed(to), ts, hits: 1 };
  st.pt = d.pt;
  st.book.push(d);
  st.book = st.book.filter(e => (ts >= e.ts ? ts - e.ts : 0n) <= KEEP);
  retweak(st);
  return true;
}

export function ratchetNew(to, ts0) {
  if (to.length !== OUT) throw new Error('to harus ' + OUT + ' byte');
  const ts = BigInt(ts0);
  const valid = shoelaceValid(to);
  const first = valid ? pointOf(to) : HOME;
  const dr = valid ? deltarateSeed(to) : 0n;
  const st = fresh(first, dr, ts);
  if (valid) directTo(st, to, ts);
  return st;
}

export function ratchetBegin(st, t0) {
  const t = BigInt(t0);
  if (st.inTx !== 0n) return false;
  const diff = t >= st.timestamp ? t - st.timestamp : st.timestamp - t;
  if (diff > KEEP) return false;
  st.inTx = t;
  return true;
}

export function ratchetEnd(st) { st.inTx = 0n; }

export function ratchetAnchorKey(st) {
  const r3 = add(add(R3, Number(st.born % SPAN)), 1);
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    mk[i] = (rotl(rotl(rotl(st.anchor[(i + P6) % W], rotFor(i, 0)), r3), r3) ^ mul(st.anchor[(i + P3) % W], GOLDEN) ^ lo32(st.born)) >>> 0;
  }
  const out = new Uint8Array(OUT);
  for (let i = 0; i < W; i++) put32(out, i * WB, mk[i]);
  return out;
}

function absorb(st, msg) {
  const phase = Number(st.position % BigInt(W));
  const ak = ratchetAnchorKey(st);
  const md = meanData(ak, st.timestamp);
  for (let j = 0; j < msg.length; j++) {
    const wi = Math.floor(j / WB) % W;
    const pct = ((GOLDEN + wi) * WB) % PCT;
    const rot = (wi % PCT < pct) ? ROT_ODD[(wi + phase) % W] : ROT_EVEN[(wi + phase) % W];
    const dual = i144(BigInt(msg[j]));
    addSeed(dual, mul(wi + P3, PREFIX));
    addSeed(dual, PREFIX);
    addSeed(dual, lo32(md));
    const dv = toU32(dual);
    st.ck[wi] = (rotl(st.ck[wi], rot % BITS) ^ mul(dv, GOLDEN) ^ st.ck[(wi + P3) % W] ^ mul(j, PREFIX) ^ add(lo32(st.twa), PREFIX)) >>> 0;
    st.ck[(wi + P1) % W] = (rotl(st.ck[(wi + P1) % W], ROT_ODD[(wi + P1 + phase) % W] % BITS) ^ dv ^ st.ck[(wi + P6) % W] ^ lo32(st.twb)) >>> 0;
  }
  anchorStep(st.ck, phase, st.timestamp, st.twa, st.twb);
}

function emit(st) {
  const phase = Number(st.position % BigInt(W));
  const r3 = add(add(R3, lo32(st.timestamp) % Number(SPAN)), 1);
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const slot = i % WB;
    let v = (st.ck[i] ^ st.anchor[i]) >>> 0;
    for (let s = 0; s <= slot; s++) v = rotl(v, add(rot, s) % BITS);
    mk[i] = (add(v, st.ck[(i + P3) % W]) ^ mul(st.ck[(i + P6) % W], GOLDEN) ^ rotl(st.ck[(i + P3) % W], r2) ^ rotl(rotl(rotl(st.ck[(i + P6) % W], r2), r3), r3) ^ mul(lo32(st.position), PREFIX) ^ add(lo32(st.twa), lo32(st.twb))) >>> 0;
  }
  const out = new Uint8Array(OUT);
  for (let i = 0; i < W; i++) put32(out, i * WB, mk[i]);
  return out;
}

export function ratchetAdvance(st, msg) {
  if (st.inTx === 0n) return null;
  absorb(st, msg);
  const first = emit(st);
  st.position += 1n;
  absorb(st, first);
  const second = emit(st);
  st.position += 1n;
  return second;
}

export function ratchetAnchorDirect(st, tsProof) {
  if (st.inTx === 0n) return null;
  if (BigInt(tsProof) !== st.inTx) return null;
  const ak = ratchetAnchorKey(st);
  const sl = shoelace(ak);
  const cl = nsacClass(ak);
  const out = Uint8Array.from(ak);
  out[0] ^= (cl + PREFIX) & 255;
  out[OUT - 1] ^= (Number((sl >> BigInt(SH)) & 0xFFn) + PREFIX) & 255;
  return out;
}

export function meanWide(st, ts0) {
  const ts = BigInt(ts0);
  const b = fresh(st.first, st.firstDr, st.born);
  b.inTx = 1n;
  const ak = ratchetAnchorKey(st);
  const msg = new Uint8Array(OUT + U64B);
  msg.set(ak, 0);
  put64(msg, OUT, ts / WINDOW);
  return ratchetAdvance(b, msg) || new Uint8Array(OUT);
}

export function recoverOk(st, ts0, anchor, mean) {
  const ts = BigInt(ts0);
  if (!eq(anchor, ratchetAnchorKey(st))) return false;
  const back = ts >= WINDOW ? ts - WINDOW : 0n;
  return eq(mean, meanWide(st, ts)) || eq(mean, meanWide(st, back));
}

export function ratchetSave(st) {
  const v = new Uint8Array(FILE);
  put64(v, 0, st.position);
  for (let j = 0; j < W; j++) put32(v, AT_CK + j * WB, st.ck[j]);
  put64(v, AT_TWA, st.twa);
  put64(v, AT_TWB, st.twb);
  v.set(pointBytes(st.pt), AT_PT);
  v.set(pointBytes(st.first), AT_FIRST);
  put64(v, AT_DR, st.firstDr);
  put64(v, AT_BORN, st.born);
  return v;
}

export function ratchetLoad(raw, ts0, to) {
  if (raw.length !== FILE) return null;
  const ts = BigInt(ts0);
  const first = pointFrom(raw, AT_FIRST);
  const firstDr = le64(raw, AT_DR);
  const born = le64(raw, AT_BORN);
  const st = fresh(first, firstDr, born);
  st.timestamp = ts;
  st.position = le64(raw, 0);
  for (let j = 0; j < W; j++) st.ck[j] = le32(raw, AT_CK + j * WB);
  st.twa = le64(raw, AT_TWA);
  st.twb = le64(raw, AT_TWB);
  st.pt = pointFrom(raw, AT_PT);
  if (shoelaceValid(to)) directTo(st, to, ts);
  return st;
}

export function ratchetLink(st, prev, header, payload, tsProof) {
  if (!ratchetBegin(st, tsProof)) return null;
  const input = new Uint8Array(OUT + header.length + payload.length);
  input.set(prev, 0);
  input.set(header, OUT);
  input.set(payload, OUT + header.length);
  const out = ratchetAdvance(st, input);
  ratchetEnd(st);
  return out;
}

const nsacCapacity = (sl, cl) => (Number(sl % BigInt(NSAC - cl + 1)) + 1) * (cl + 1);

function derive(st, msg, parity) {
  for (let n = 0; n < TRIES; n++) {
    const b = fresh(st.first, st.firstDr, st.born);
    b.inTx = 1n;
    const first = ratchetAdvance(b, msg);
    if (!first) return null;
    const sl = shoelace(first);
    const cl = nsacClass(first);
    const extra = (nsacCapacity(sl, cl) % Number(SPAN)) + 1;
    const tagged = new Uint8Array(1 + 16 + U64B + 4 + msg.length + extra);
    tagged[0] = parity;
    for (let i = 0; i < 16; i++) tagged[1 + i] = Number((sl >> BigInt(8 * i)) & 0xFFn);
    put64(tagged, 17, st.born);
    put32(tagged, 17 + U64B, n);
    tagged.set(msg, 17 + U64B + 4);
    tagged.fill(PREFIX, 17 + U64B + 4 + msg.length);
    const dRaw = ratchetAdvance(b, tagged);
    if (!dRaw) return null;
    const odd = (dRaw[0] & PREFIX) !== 0;
    if (odd === (parity === 1) && shoelaceValid(dRaw)) {
      const d = Uint8Array.from(dRaw);
      d[0] ^= FLIP;
      d[OUT - 1] ^= FLIP;
      return d;
    }
  }
  return null;
}

export function addressCreate(st, msg, parity, ts) {
  const a = derive(st, msg, parity);
  if (!a) return null;
  const b = derive(st, msg, parity);
  if (!b || !eq(a, b)) return null;
  st.lock = BigInt(ts);
  return a;
}

export function addressVerify(st, msg, addr) {
  const parity = (((addr[0] ^ FLIP) & PREFIX) !== 0) ? 1 : 0;
  const want = derive(st, msg, parity);
  if (!want) return false;
  for (let i = W - 1; i >= 0; i--) {
    const slot = i % WB;
    for (let s = 0; s < WB; s++) {
      const at = i * WB + ((slot + s) % WB);
      if (want[at] !== addr[at]) return false;
    }
  }
  return true;
}

export const sai288Odd = (msg, st, ts) => addressCreate(st, msg, 1, ts);
export const sai288Even = (msg, st, ts) => addressCreate(st, msg, 0, ts);

export function txBytes(t) {
  const v = new Uint8Array(1 + OUT + 16 + t.data.length);
  v[0] = t.kind;
  v.set(t.to, 1);
  for (let i = 0; i < 16; i++) v[1 + OUT + i] = Number((BigInt(t.amount) >> BigInt(8 * i)) & 0xFFn);
  v.set(t.data, 1 + OUT + 16);
  return v;
}

export function txChunks(b) {
  if (b.length > CHUNK_BYTES * CHUNKS) return null;
  const out = [];
  for (let i = 0; i < b.length; i += CHUNK_BYTES) out.push(b.subarray(i, Math.min(i + CHUNK_BYTES, b.length)));
  return out;
}

export function transact(st, t, prev, presented, ts0) {
  const ts = BigInt(ts0);
  if (!eq(presented, ratchetAnchorKey(st))) return null;
  const body = txBytes(t);
  if (!txChunks(body)) return null;
  if (!ratchetBegin(st, ts)) return null;
  if (!directTo(st, t.to, ts)) { ratchetEnd(st); return null; }
  const ck0 = Uint32Array.from(st.ck);
  const p0 = st.position;
  const input = new Uint8Array(OUT + body.length);
  input.set(prev, 0);
  input.set(body, OUT);
  const a = ratchetAdvance(st, input);
  const ck1 = Uint32Array.from(st.ck);
  const p1 = st.position;
  st.ck = Uint32Array.from(ck0);
  st.position = p0;
  const b = ratchetAdvance(st, input);
  ratchetEnd(st);
  if (a && b && eq(a, b) && eq(st.ck, ck1) && st.position === p1) {
    st.lock = ts;
    return b;
  }
  st.ck = Uint32Array.from(ck0);
  st.position = p0;
  return null;
}

export function farthest(st) {
  let best = -1;
  let top = -1;
  for (let i = 0; i < st.book.length; i++) {
    const dx = st.book[i].pt.x - st.pt.x;
    const dy = st.book[i].pt.y - st.pt.y;
    const dz = st.book[i].pt.z - st.pt.z;
    const d = dx * dx + dy * dy + dz * dz;
    if (d > top) { top = d; best = i; }
  }
  return best < 0 ? null : st.book[best].to;
}

export function nanUnits() {
  const v = [];
  for (let c = 0; c < NSAC; c++) v.push({ class: c, item: null, held: false, ts: 0n });
  return v;
}

export function quarantine(units, cls, item, ts0) {
  for (const u of units) {
    if (u.class === cls && u.item === null) { u.item = Uint8Array.from(item); u.held = true; u.ts = BigInt(ts0); return true; }
  }
  return false;
}

export function fill(units, cls, block, ts0) {
  for (const u of units) {
    if (u.class === cls && (u.item === null || u.held)) { u.item = Uint8Array.from(block); u.held = false; u.ts = BigInt(ts0); return true; }
  }
  return false;
}

export function sweep(units, ts0) {
  const ts = BigInt(ts0);
  for (const u of units) {
    if (u.held && (ts >= u.ts ? ts - u.ts : 0n) > WINDOW) { u.item = null; u.held = false; }
  }
}

export function hex(b) {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export const toHex = b => hex(b).toUpperCase();

export function sai288Bare(msg) {
  const st = ratchetNew(new Uint8Array(OUT), 0);
  st.inTx = 1n;
  return ratchetAdvance(st, msg) || new Uint8Array(OUT);
}

export function hexDecode(s) {
  const t = String(s).trim();
  const v = [];
  const ok = c => /^[0-9a-fA-F]$/.test(c);
  for (let i = 0; i + 1 < t.length; i += 2) {
    if (!ok(t[i]) || !ok(t[i + 1])) continue;
    v.push(parseInt(t[i] + t[i + 1], 16));
  }
  return new Uint8Array(v);
}

export function ratchetLinkChecked(chain, anchors) {
  if (!anchors || anchors.length === 0) return null;
  for (const a of anchors) if (a.length !== ANCHOR) return null;
  const st = ratchetNew(new Uint8Array(OUT), 0);
  st.inTx = 1n;
  const input = new Uint8Array(OUT + anchors.length * ANCHOR);
  input.set(chain, 0);
  anchors.forEach((a, i) => input.set(a, OUT + i * ANCHOR));
  return ratchetAdvance(st, input);
}
