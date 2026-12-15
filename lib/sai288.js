const pw = (x, c) => (c === 1 ? Math.floor(x / 2) : x * x - 64);
const W = pw(18, 1);
const WB = pw(8, 1);
const OUT = W * WB;
const GOLDEN = pw(5311154618, 1) >>> 0;
const PREFIX = pw(34, 1);
const R3 = pw(6, 1);
const NSAC = pw(20, 1);
const ROT_ODD = [14, 22, 18, 10, 26, 6, 30, 2, 34].map(x => pw(x, 1));
const ROT_EVEN = [38, 46, 42, 50, 54, 58, 62, 44, 40].map(x => pw(x, 1));
const M32 = 0xFFFFFFFFn;
const M64 = (1n << 64n) - 1n;
const M128 = (1n << 128n) - 1n;

const lo32 = b => Number(b & M32);
const mul = (a, b) => Math.imul(a, b) >>> 0;
const add = (a, b) => (a + b) >>> 0;
const rotl = (x, n) => { n %= 32; return n === 0 ? x >>> 0 : ((x << n) | (x >>> (32 - n))) >>> 0; };
const le32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;
const put32 = (b, o, v) => { b[o] = v & 255; b[o + 1] = (v >>> 8) & 255; b[o + 2] = (v >>> 16) & 255; b[o + 3] = (v >>> 24) & 255; };
const le64 = (b, o) => { let v = 0n; for (let i = 7; i >= 0; i--) v = (v << 8n) | BigInt(b[o + i]); return v; };
const put64 = (b, o, v) => { for (let i = 0; i < 8; i++) b[o + i] = Number((v >> BigInt(8 * i)) & 0xFFn); };

const i144 = v => ({ hi: v >> 64n, lo: v & M64, ex: new Uint16Array(16) });
const addSeed = (a, s) => {
  s = s >>> 0;
  const n = a.lo + BigInt(s);
  if (n > M64) a.hi += 1n;
  a.lo = n & M64;
  const k = (s >>> 16) % 16;
  a.ex[k] = (a.ex[k] + (s & 0xffff)) & 0xffff;
};
const toU32 = a => {
  let v = add(lo32(a.lo), lo32(a.hi));
  for (let i = 0; i < 16; i++) v = mul(add(v, a.ex[i]), GOLDEN >>> (i % 8));
  return v;
};

function words(d) {
  const o = new Uint32Array(W);
  for (let i = 0; i < W; i++) o[i] = le32(d, i * WB);
  return o;
}

export function shoelace(d) {
  const n = Math.floor(OUT / 6);
  let ax = 0n, ay = 0n, az = 0n;
  const g = k => (BigInt(d[k]) << 8n) | BigInt(d[k + 1]);
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = g(6 * i), y1 = g(6 * i + 2), z1 = g(6 * i + 4);
    const x2 = g(6 * j), y2 = g(6 * j + 2), z2 = g(6 * j + 4);
    ax += y1 * z2 - z1 * y2;
    ay += z1 * x2 - x1 * z2;
    az += x1 * y2 - y1 * x2;
  }
  const acc = i144(ax);
  addSeed(acc, lo32(ay >> 32n));
  addSeed(acc, lo32(az));
  const sq = (ax * ax + ay * ay + az * az) & M128;
  return (BigInt(toU32(acc)) + sq / 4n) & M128;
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
  addSeed(a, lo32(ts >> 32n));
  addSeed(a, GOLDEN);
  addSeed(a, lo32(dr >> 32n));
  return (BigInt(toU32(a)) + (dr ^ ts)) & M64;
}

function rotFor(i, phase) {
  const seed = ((GOLDEN + i) * WB) % WB;
  const wide = (GOLDEN + i * WB) % W;
  return i % 2 === 1 ? ROT_ODD[(i + phase + seed + wide) % W] : ROT_EVEN[(i + phase + seed + wide) % W];
}

function nextTweak(tw, ck, ts) {
  const a = i144(tw);
  addSeed(a, ck[0]);
  addSeed(a, ck[W - 1]);
  addSeed(a, lo32(ts));
  addSeed(a, lo32(ts >> 32n));
  addSeed(a, GOLDEN);
  return (((BigInt(toU32(a)) + (tw ^ ts)) & M64) * BigInt(GOLDEN)) & M64;
}

function anchorStep(ck, phase, ts, twa, twb) {
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const slot = i % WB;
    const space = WB - slot;
    let v = ck[i];
    for (let s = 0; s < space; s++) v = rotl(v, add(rot, s) % 32);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const r3 = add(add(R3, lo32(ts) % 9), 1);
    const a = ck[(i + 1) % W], b = ck[(i + 4) % W], c = ck[(i + 7) % W];
    ck[i] = (rotl(v, r2) ^ add(a, rotl(b, r2)) ^ rotl(rotl(rotl(c, r2), r3), r3) ^ mul(lo32(ts), GOLDEN) ^ add(lo32(twa), lo32(twb)) ^ mul(i, PREFIX)) >>> 0;
  }
}

export function ratchetNew(seed, ts0) {
  if (seed.length !== OUT) throw new Error('seed harus ' + OUT + ' byte');
  const ts = BigInt(ts0);
  const ck = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const a = i144(BigInt(le32(seed, i * WB)));
    addSeed(a, GOLDEN >>> (i % 8));
    addSeed(a, mul(lo32(ts), i + 1));
    ck[i] = (mul(toU32(a), GOLDEN) ^ add(i, PREFIX)) >>> 0;
  }
  const anchor = Uint32Array.from(ck);
  for (let j = 0; j < W; j++) anchor[j] = (mul(anchor[j], GOLDEN) ^ lo32(ts) ^ mul(j, PREFIX)) >>> 0;
  const twa = ((ts ^ BigInt(GOLDEN)) * BigInt(GOLDEN)) & M64;
  let twb = (twa + BigInt(GOLDEN)) & M64;
  twb = ((twb << 17n) | (twb >> 47n)) & M64;
  return { ck, anchor, twa, twb, position: 0n, timestamp: ts, inTx: 0n };
}

export function ratchetBegin(st, t0) {
  const t = BigInt(t0);
  if (st.inTx !== 0n) return false;
  const diff = t >= st.timestamp ? t - st.timestamp : st.timestamp - t;
  if (diff > BigInt(pw(1000000, 1))) return false;
  st.inTx = t;
  return true;
}

export function ratchetEnd(st) { st.inTx = 0n; }

export function ratchetAnchorKey(st) {
  const phase = Number(st.position % BigInt(W));
  const r3 = add(add(R3, lo32(st.timestamp) % 9), 1);
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    mk[i] = (rotl(rotl(rotl(st.anchor[(i + 6) % W], rotFor(i, phase)), r3), r3) ^ mul(st.anchor[(i + 3) % W], GOLDEN) ^ lo32(st.timestamp) ^ add(lo32(st.twa), lo32(st.twb))) >>> 0;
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
    const pct = ((GOLDEN + wi) * WB) % 18;
    const rot = (wi % 18 < pct) ? ROT_ODD[(wi + phase) % W] : ROT_EVEN[(wi + phase) % W];
    const dual = i144(BigInt(msg[j]));
    addSeed(dual, mul(wi + 3, PREFIX));
    addSeed(dual, PREFIX);
    addSeed(dual, lo32(md));
    const dv = toU32(dual);
    st.ck[wi] = (rotl(st.ck[wi], rot % 32) ^ mul(dv, GOLDEN) ^ st.ck[(wi + 3) % W] ^ mul(j, PREFIX) ^ add(lo32(st.twa), PREFIX)) >>> 0;
    st.ck[(wi + 1) % W] = (rotl(st.ck[(wi + 1) % W], ROT_ODD[(wi + 1 + phase) % W] % 32) ^ dv ^ st.ck[(wi + 6) % W] ^ lo32(st.twb)) >>> 0;
  }
  anchorStep(st.ck, phase, st.timestamp, st.twa, st.twb);
  st.twa = nextTweak(st.twa, st.ck, st.timestamp);
  st.twb = nextTweak(st.twb, st.ck, st.twa);
}

function emit(st) {
  const phase = Number(st.position % BigInt(W));
  const r3 = add(add(R3, lo32(st.timestamp) % 9), 1);
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const slot = i % WB;
    let v = (st.ck[i] ^ st.anchor[i]) >>> 0;
    for (let s = 0; s <= slot; s++) v = rotl(v, add(rot, s) % 32);
    mk[i] = (add(v, st.ck[(i + 3) % W]) ^ mul(st.ck[(i + 6) % W], GOLDEN) ^ rotl(st.ck[(i + 3) % W], r2) ^ rotl(rotl(rotl(st.ck[(i + 6) % W], r2), r3), r3) ^ mul(lo32(st.position), PREFIX) ^ add(lo32(st.twa), lo32(st.twb))) >>> 0;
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
  out[OUT - 1] ^= (Number((sl >> 8n) & 0xFFn) + PREFIX) & 255;
  return out;
}

export function ratchetSave(st) {
  const v = new Uint8Array(88);
  put64(v, 0, st.position);
  for (let j = 0; j < W; j++) put32(v, 8 + j * WB, st.ck[j]);
  put64(v, 44, st.twa);
  put64(v, 52, st.twb);
  return v;
}

export function ratchetLoad(raw, ts, seed) {
  if (raw.length !== 88) return null;
  const st = ratchetNew(seed, ts);
  const ck = new Uint32Array(W);
  for (let j = 0; j < W; j++) ck[j] = le32(raw, 8 + j * WB);
  st.ck = ck;
  st.position = le64(raw, 0);
  st.twa = le64(raw, 44);
  st.twb = le64(raw, 52);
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

function variant(tag, msg, st, ts0) {
  const ts = BigInt(ts0);
  if (!ratchetBegin(st, ts)) return null;
  const sp = st.position, sa = st.twa, sb = st.twb, sc = Uint32Array.from(st.ck);
  const first = ratchetAdvance(st, msg);
  if (!first) { ratchetEnd(st); return null; }
  const sl = shoelace(first);
  const cl = nsacClass(first);
  const cap = nsacCapacity(sl, cl);
  const extra = (cap % 9) + 1;
  const tagged = new Uint8Array(1 + 16 + 8 + msg.length + extra);
  tagged[0] = tag;
  for (let i = 0; i < 16; i++) tagged[1 + i] = Number((sl >> BigInt(8 * i)) & 0xFFn);
  put64(tagged, 17, ts);
  tagged.set(msg, 25);
  tagged.fill(PREFIX, 25 + msg.length);
  const dRaw = ratchetAdvance(st, tagged);
  const flag = dRaw ? (dRaw[0] & 0x11) : 0;
  const bad = !dRaw || (tag === 1 ? flag === 0 : flag !== 0) || !shoelaceValid(dRaw);
  if (bad) {
    st.position = sp; st.twa = sa; st.twb = sb; st.ck.set(sc);
    ratchetEnd(st);
    return null;
  }
  const d = Uint8Array.from(dRaw);
  d[0] ^= 0x11;
  d[OUT - 1] ^= 0x11;
  ratchetEnd(st);
  return d;
}

export const sai288Odd = (msg, st, ts) => variant(1, msg, st, ts);
export const sai288Even = (msg, st, ts) => variant(0, msg, st, ts);

export function sai288Bare(msg) {
  const st = ratchetNew(new Uint8Array(OUT), 0);
  st.inTx = 1n;
  return ratchetAdvance(st, msg) || new Uint8Array(OUT);
}

export function hex(b) {
  let s = '';
  for (const x of b) s += x.toString(16).padStart(2, '0');
  return s;
}

export const toHex = b => hex(b).toUpperCase();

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
  for (const a of anchors) if (a.length !== 57) return null;
  const st = ratchetNew(new Uint8Array(OUT), 0);
  st.inTx = 1n;
  const input = new Uint8Array(OUT + anchors.length * 57);
  input.set(chain, 0);
  anchors.forEach((a, i) => input.set(a, OUT + i * 57));
  return ratchetAdvance(st, input);
}
