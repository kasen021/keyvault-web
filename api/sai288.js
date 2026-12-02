const W = 9;
const WB = 4;
const OUT = W * WB;
const GOLDEN = Math.imul(5311154618 / 2 | 0, 1) >>> 0;
const PREFIX = (34 / 2) >>> 0;
const R3 = (6 / 2) >>> 0;
const NSAC = 10;

const ROT_ODD = [7,11,9,5,13,3,15,1,17];
const ROT_EVEN = [19,23,21,25,27,29,31,22,20];

function pw(x, c) {
  if (c === 1) return Math.floor(x / 2);
  return x * x - 64;
}

const GOLDEN32 = pw(5311154618, 1) >>> 0;

function imul32(a, b) { return Math.imul(a, b) >>> 0; }
function add32(a, b) { return (a + b) >>> 0; }
function xor32(a, b) { return (a ^ b) >>> 0; }
function rotl32(x, n) { n = n % 32; if (n === 0) return x >>> 0; return ((x << n) | (x >>> (32 - n))) >>> 0; }

function newState() {
  return {
    ck: new Uint32Array(W),
    anchor: new Uint32Array(W),
    tw_a: BigInt(0),
    tw_b: BigInt(0),
    position: BigInt(0),
    timestamp: BigInt(0),
    in_tx: BigInt(0),
  };
}

function i144New(v) {
  return { hi: BigInt(v) >> 64n, lo: BigInt(v) & 0xFFFFFFFFFFFFFFFFn, ex: new Uint16Array(16) };
}

function i144AddSeed(acc, seed) {
  seed = seed >>> 0;
  const newLo = acc.lo + BigInt(seed);
  if (newLo > 0xFFFFFFFFFFFFFFFFn) { acc.hi += 1n; }
  acc.lo = newLo & 0xFFFFFFFFFFFFFFFFn;
  const slot = (seed >>> 16) % 16;
  acc.ex[slot] = (acc.ex[slot] + (seed & 0xffff)) & 0xffff;
}

function i144ToU32(acc) {
  let v = (Number(acc.lo & 0xFFFFFFFFn) + Number(acc.hi & 0xFFFFFFFFn)) >>> 0;
  for (let i = 0; i < 16; i++) {
    v = add32(v, acc.ex[i]);
    v = imul32(v, GOLDEN32 >>> (i % 8));
  }
  return v;
}

function rotFor(i, phase) {
  const seed = (GOLDEN32 + i) * WB % WB;
  const wide = (GOLDEN32 + i * WB) % W;
  if (i % 2 === 1) return ROT_ODD[(i + phase + seed + wide) % W];
  return ROT_EVEN[(i + phase + seed + wide) % W];
}

function nextTweak(tw, ck, ts) {
  const acc = i144New(tw);
  i144AddSeed(acc, ck[0]);
  i144AddSeed(acc, ck[W - 1]);
  i144AddSeed(acc, Number(ts & 0xFFFFFFFFn));
  i144AddSeed(acc, Number(ts >> 32n));
  i144AddSeed(acc, GOLDEN32);
  const v = BigInt(i144ToU32(acc));
  return ((v + (tw ^ ts)) * BigInt(GOLDEN32)) & 0xFFFFFFFFFFFFFFFFn;
}

function anchorStep(ck, phase, ts, tw_a, tw_b) {
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const slot = i % WB;
    const space = WB - slot;
    let v = ck[i];
    for (let s = 0; s < space; s++) v = rotl32(v, (rot + s) % 32);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const r3 = (R3 + Number(ts % 9n) + 1) >>> 0;
    const a = ck[(i + 1) % W];
    const b = ck[(i + 4) % W];
    const c = ck[(i + 7) % W];
    ck[i] = xor32(
      xor32(
        xor32(
          xor32(
            xor32(rotl32(v, r2), add32(a, rotl32(b, r2))),
            rotl32(rotl32(rotl32(c, r2), r3), r3)
          ),
          imul32(Number(ts & 0xFFFFFFFFn), GOLDEN32)
        ),
        (Number(tw_a & 0xFFFFFFFFn) + Number(tw_b & 0xFFFFFFFFn)) >>> 0
      ),
      imul32(i, PREFIX)
    );
  }
}

function ratchetAnchorKey(st) {
  const phase = Number(st.position % BigInt(W));
  const r3 = (R3 + Number(st.timestamp % 9n) + 1) >>> 0;
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    mk[i] = xor32(
      xor32(
        xor32(
          rotl32(rotl32(rotl32(st.anchor[(i + 6) % W], rot), r3), r3),
          imul32(st.anchor[(i + 3) % W], GOLDEN32)
        ),
        Number(st.timestamp & 0xFFFFFFFFn)
      ),
      (Number(st.tw_a & 0xFFFFFFFFn) + Number(st.tw_b & 0xFFFFFFFFn)) >>> 0
    );
  }
  const out = new Uint8Array(OUT);
  for (let i = 0; i < W; i++) {
    const b = new Uint8Array(new Uint32Array([mk[i]]).buffer);
    out.set(b, i * WB);
  }
  return out;
}

function ratchetAbsorb(st, msg) {
  const phase = Number(st.position % BigInt(W));
  const ak = ratchetAnchorKey(st);
  const md = meanData(ak, st.timestamp);
  for (let j = 0; j < msg.length; j++) {
    const wi = Math.floor(j / WB) % W;
    const pct = (GOLDEN32 + wi) * WB % 18;
    const rot = (wi % 18 < pct) ? ROT_ODD[(wi + phase) % W] : ROT_EVEN[(wi + phase) % W];
    const acc = i144New(msg[j]);
    i144AddSeed(acc, imul32(wi + 3, PREFIX));
    i144AddSeed(acc, PREFIX);
    i144AddSeed(acc, Number(md & 0xFFFFFFFFn));
    const dualV = i144ToU32(acc);
    st.ck[wi] = xor32(
      xor32(
        xor32(
          xor32(rotl32(st.ck[wi], rot % 32), imul32(dualV, GOLDEN32)),
          st.ck[(wi + 3) % W]
        ),
        imul32(j, PREFIX)
      ),
      add32(Number(st.tw_a & 0xFFFFFFFFn), PREFIX)
    );
    st.ck[(wi + 1) % W] = xor32(
      xor32(
        xor32(rotl32(st.ck[(wi + 1) % W], ROT_ODD[(wi + 1 + phase) % W] % 32), dualV),
        st.ck[(wi + 6) % W]
      ),
      Number(st.tw_b & 0xFFFFFFFFn)
    );
  }
  anchorStep(st.ck, phase, st.timestamp, st.tw_a, st.tw_b);
  st.tw_a = nextTweak(st.tw_a, st.ck, st.timestamp);
  st.tw_b = nextTweak(st.tw_b, st.ck, st.tw_a);
}

function ratchetEmit(st) {
  const phase = Number(st.position % BigInt(W));
  const r3 = (R3 + Number(st.timestamp % 9n) + 1) >>> 0;
  const mk = new Uint32Array(W);
  for (let i = 0; i < W; i++) {
    const rot = rotFor(i, phase);
    const r2 = ROT_ODD[(i + phase + 1) % W];
    const slot = i % WB;
    let v = xor32(st.ck[i], st.anchor[i]);
    for (let s = 0; s <= slot; s++) v = rotl32(v, (rot + s) % 32);
    mk[i] = xor32(
      xor32(
        xor32(
          xor32(
            xor32(add32(v, st.ck[(i + 3) % W]), imul32(st.ck[(i + 6) % W], GOLDEN32)),
            rotl32(st.ck[(i + 3) % W], r2)
          ),
          rotl32(rotl32(rotl32(st.ck[(i + 6) % W], r2), r3), r3)
        ),
        imul32(Number(st.position & 0xFFFFFFFFn), PREFIX)
      ),
      add32(Number(st.tw_a & 0xFFFFFFFFn), Number(st.tw_b & 0xFFFFFFFFn))
    );
  }
  const out = new Uint8Array(OUT);
  for (let i = 0; i < W; i++) {
    const b = new Uint8Array(new Uint32Array([mk[i]]).buffer);
    out.set(b, i * WB);
  }
  return out;
}

function ratchetAdvance(st, msg) {
  if (st.in_tx === 0n) return null;
  ratchetAbsorb(st, msg);
  const first = ratchetEmit(st);
  st.position += 1n;
  ratchetAbsorb(st, first);
  const second = ratchetEmit(st);
  st.position += 1n;
  return second;
}

function shoelace(d) {
  const n = Math.floor(OUT / 6);
  let ax = 0n, ay = 0n, az = 0n;
  for (let i = 0; i < n; i++) {
    const j = (i + 1) % n;
    const x1 = (BigInt(d[6*i]) << 8n) | BigInt(d[6*i+1]);
    const y1 = (BigInt(d[6*i+2]) << 8n) | BigInt(d[6*i+3]);
    const z1 = (BigInt(d[6*i+4]) << 8n) | BigInt(d[6*i+5]);
    const x2 = (BigInt(d[6*j]) << 8n) | BigInt(d[6*j+1]);
    const y2 = (BigInt(d[6*j+2]) << 8n) | BigInt(d[6*j+3]);
    const z2 = (BigInt(d[6*j+4]) << 8n) | BigInt(d[6*j+5]);
    ax += y1*z2 - z1*y2;
    ay += z1*x2 - x1*z2;
    az += x1*y2 - y1*x2;
  }
  const acc = { hi: ax >> 64n, lo: ax & 0xFFFFFFFFFFFFFFFFn, ex: new Uint16Array(16) };
  i144AddSeed(acc, Number((ay >> 32n) & 0xFFFFFFFFn));
  i144AddSeed(acc, Number(az & 0xFFFFFFFFn));
  const base = (ax*ax + ay*ay + az*az) < 0n ? -((-ax*ax - ay*ay - az*az) / 4n) : (ax*ax + ay*ay + az*az) / 4n;
  return (BigInt(i144ToU32(acc)) + base) & 0xFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFFn;
}

function shoelaceValid(d) { return shoelace(d) > 0n; }

function nsacClass(d) { return Number(shoelace(d) % BigInt(NSAC)); }

function deltarateSeed(d) {
  let odd = 0n, even = 0n;
  for (let i = 0; i < W; i++) {
    const w = BigInt(d[i*WB] | (d[i*WB+1]<<8) | (d[i*WB+2]<<16) | (d[i*WB+3]<<24));
    if (i % 2 === 1) odd += w; else even += w;
  }
  return odd >= even ? odd - even : even - odd;
}

function meanData(d, ts) {
  const dr = deltarateSeed(d);
  const acc = { hi: dr >> 64n, lo: dr & 0xFFFFFFFFFFFFFFFFn, ex: new Uint16Array(16) };
  i144AddSeed(acc, Number(ts & 0xFFFFFFFFn));
  i144AddSeed(acc, Number(ts >> 32n));
  i144AddSeed(acc, GOLDEN32);
  i144AddSeed(acc, Number(dr >> 32n));
  return (BigInt(i144ToU32(acc)) + (dr ^ ts)) & 0xFFFFFFFFFFFFFFFFn;
}

function ratchetNew(seed, timestamp) {
  const st = newState();
  st.timestamp = BigInt(timestamp);
  for (let i = 0; i < W; i++) {
    const raw = (seed[i*WB] | (seed[i*WB+1]<<8) | (seed[i*WB+2]<<16) | (seed[i*WB+3]<<24)) >>> 0;
    const acc = i144New(raw);
    i144AddSeed(acc, GOLDEN32 >>> (i % 8));
    i144AddSeed(acc, imul32(Number(st.timestamp & 0xFFFFFFFFn), i + 1));
    st.ck[i] = xor32(imul32(i144ToU32(acc), GOLDEN32), (i + PREFIX) >>> 0);
  }
  for (let j = 0; j < W; j++) {
    st.anchor[j] = xor32(xor32(imul32(st.ck[j], GOLDEN32), Number(st.timestamp & 0xFFFFFFFFn)), imul32(j, PREFIX));
  }
  st.tw_a = (BigInt(timestamp) ^ BigInt(GOLDEN32)) * BigInt(GOLDEN32) & 0xFFFFFFFFFFFFFFFFn;
  st.tw_b = ((st.tw_a + BigInt(GOLDEN32)) & 0xFFFFFFFFFFFFFFFFn);
  st.tw_b = (st.tw_b << 17n | st.tw_b >> 47n) & 0xFFFFFFFFFFFFFFFFn;
  return st;
}

function nsacCapacity(sl, cl) {
  const unit = Number(sl % BigInt(NSAC - cl + 1)) + 1;
  return unit * (cl + 1);
}

export function sai288Odd(msg, seed, timestamp) {
  const st = ratchetNew(seed, timestamp);
  st.in_tx = BigInt(timestamp);
  const snapPos = st.position, snapTwA = st.tw_a, snapTwB = st.tw_b;
  const snapCk = st.ck.slice();
  const first = ratchetAdvance(st, msg);
  if (!first) return null;
  const sl = shoelace(first);
  const cl = nsacClass(first);
  const cap = nsacCapacity(sl, cl);
  const extra = (cap % 9) + 1;
  const tagged = new Uint8Array(1 + 16 + 8 + msg.length + extra);
  tagged[0] = 1;
  for (let i = 0; i < 8; i++) tagged[1+i] = Number((sl >> BigInt(i*8)) & 0xffn);
  for (let i = 0; i < 8; i++) tagged[9+i] = Number((BigInt(timestamp) >> BigInt(i*8)) & 0xffn);
  tagged.set(msg, 17);
  tagged.fill(PREFIX, 17 + msg.length);
  const dRaw = ratchetAdvance(st, tagged);
  if (!dRaw || (dRaw[0] & 0x11) === 0 || !shoelaceValid(dRaw)) {
    st.position = snapPos; st.tw_a = snapTwA; st.tw_b = snapTwB; st.ck.set(snapCk);
    return null;
  }
  const d = dRaw.slice();
  d[0] ^= 0x11; d[OUT-1] ^= 0x11;
  return d;
}

export function sai288Even(msg, seed, timestamp) {
  const st = ratchetNew(seed, timestamp);
  st.in_tx = BigInt(timestamp);
  const snapPos = st.position, snapTwA = st.tw_a, snapTwB = st.tw_b;
  const snapCk = st.ck.slice();
  const first = ratchetAdvance(st, msg);
  if (!first) return null;
  const sl = shoelace(first);
  const cl = nsacClass(first);
  const cap = nsacCapacity(sl, cl);
  const extra = (cap % 9) + 1;
  const tagged = new Uint8Array(1 + 16 + 8 + msg.length + extra);
  tagged[0] = 0;
  for (let i = 0; i < 8; i++) tagged[1+i] = Number((sl >> BigInt(i*8)) & 0xffn);
  for (let i = 0; i < 8; i++) tagged[9+i] = Number((BigInt(timestamp) >> BigInt(i*8)) & 0xffn);
  tagged.set(msg, 17);
  tagged.fill(PREFIX, 17 + msg.length);
  const dRaw = ratchetAdvance(st, tagged);
  if (!dRaw || (dRaw[0] & 0x11) !== 0 || !shoelaceValid(dRaw)) {
    st.position = snapPos; st.tw_a = snapTwA; st.tw_b = snapTwB; st.ck.set(snapCk);
    return null;
  }
  const d = dRaw.slice();
  d[0] ^= 0x11; d[OUT-1] ^= 0x11;
  return d;
}

export function toHex(d) {
  return Array.from(d).map(b => b.toString(16).padStart(2,'0')).join('').toUpperCase();
}

export function sai288Bare(msg) {
  const seed = new Uint8Array(36);
  const st = ratchetNew(seed, 0);
  st.in_tx = 1n;
  const result = ratchetAdvance(st, msg);
  if (!result) return new Uint8Array(36);
  return result;
}

export function hexDecode(s) {
  const t = s.trim();
  const b = t.split('');
  const v = [];
  let i = 0;
  while (i + 1 < b.length) {
    const hi = parseInt(b[i], 16);
    const lo = parseInt(b[i+1], 16);
    if (isNaN(hi) || isNaN(lo)) { i += 2; continue; }
    v.push((hi << 4) | lo);
    i += 2;
  }
  return new Uint8Array(v);
}

export function ratchetLinkChecked(chain, anchors) {
  if (!anchors || anchors.length === 0) return null;
  const seed = new Uint8Array(36);
  const st = ratchetNew(seed, 0);
  st.in_tx = 1n;
  const totalLen = 36 * (anchors.length + 1);
  const input = new Uint8Array(totalLen);
  let offset = 0;
  let i = 0;
  while (i < 36) { input[offset] = chain[i]; offset++; i++; }
  let j = 0;
  while (j < anchors.length) {
    let k = 0;
    while (k < 36) { input[offset] = anchors[j][k]; offset++; k++; }
    j++;
  }
  return ratchetAdvance(st, input);
}
