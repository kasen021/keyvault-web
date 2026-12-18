import { ratchetNew, ratchetLoad, ratchetSave, addressCreate, ratchetAnchorKey, meanWide, recoverOk, shoelace, hex, hexDecode } from '../lib/sai288.js';
import { randomBytes } from 'crypto';
import { redis, getSession, readToken } from '../lib/config.js';

const ADDR_MSG = new TextEncoder().encode('SAI-288');
const MONTH = 2592000;
const WINDOW = 480;
const ZERO = new Uint8Array(36);
const BAD = 'Anchor Key atau Mean Data salah atau sudah kedaluwarsa.';
const ownerAddr = () => (process.env.OWNER_SAI288 || '').toLowerCase();
const nowSec = () => Math.floor(Date.now() / 1000);

function identity(seed) {
  const st = ratchetNew(seed, 0);
  const a = addressCreate(st, ADDR_MSG, 1, 1);
  if (!a) return null;
  return { address: hex(a), anchorKey: hex(ratchetAnchorKey(st)), state: hex(ratchetSave(st)) };
}

async function register(idn, created) {
  await redis.set('acct:' + idn.address, JSON.stringify({ anchorKey: idn.anchorKey, state: idn.state, created: created || Date.now() }));
  await redis.set('anchor:' + idn.anchorKey, idn.address);
}

async function startSession(res, address) {
  const token = randomBytes(24).toString('hex');
  await redis.set('sundies:session:' + token, address, { ex: MONTH });
  res.setHeader('Set-Cookie', 'sid=' + token + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + MONTH);
}

async function limited(req, name, max) {
  const ip = String(req.headers['x-forwarded-for'] || 'x').split(',')[0].trim();
  const k = 'rl:' + name + ':' + ip;
  const n = await redis.incr(k);
  if (n === 1) await redis.expire(k, 3600);
  return n > max;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};
  const act = body.action;
  const fail = (c, m) => res.status(c).json({ success: false, error: m });
  const ok = o => res.status(200).json(Object.assign({ success: true }, o));

  if (act === 'create') {
    if (await limited(req, 'create', 5)) return fail(429, 'Terlalu banyak percobaan. Coba lagi nanti.');
    let seed = null;
    let idn = null;
    for (let t = 0; t < 20 && !idn; t++) {
      const s = new Uint8Array(randomBytes(36));
      if (shoelace(s) > 0n) { idn = identity(s); seed = s; }
    }
    if (!idn) return fail(500, 'Gagal membuat alamat. Coba lagi.');
    await register(idn, 0);
    await startSession(res, idn.address);
    return ok({ address: idn.address, anchorKey: idn.anchorKey, backup: hex(seed) });
  }

  if (act === 'login') {
    if (await limited(req, 'login', 20)) return fail(429, 'Terlalu banyak percobaan. Coba lagi nanti.');
    if (body.backup) {
      const seed = hexDecode(String(body.backup));
      if (seed.length !== 36 || shoelace(seed) <= 0n) return fail(400, 'Kode Cadangan tidak valid.');
      const idn = identity(seed);
      const raw = idn ? await redis.get('acct:' + idn.address) : null;
      if (!raw) return fail(401, 'Kode Cadangan tidak dikenal.');
      const reg = JSON.parse(raw);
      if (!reg.state) await register(idn, reg.created);
      await startSession(res, idn.address);
      return ok({ address: idn.address, anchorKey: idn.anchorKey });
    }
    const ak = hexDecode(String(body.anchorKey || ''));
    const mean = hexDecode(String(body.mean || ''));
    if (ak.length !== 36 || mean.length !== 36) return fail(400, 'Anchor Key dan Mean Data masing-masing 72 karakter heksadesimal.');
    const addr = await redis.get('anchor:' + hex(ak));
    const raw = addr ? await redis.get('acct:' + addr) : null;
    const reg = raw ? JSON.parse(raw) : null;
    if (!reg || !reg.state) return fail(401, BAD);
    const st = ratchetLoad(hexDecode(reg.state), 0, ZERO);
    if (!st || !recoverOk(st, nowSec(), ak, mean)) return fail(401, BAD);
    await startSession(res, addr);
    return ok({ address: addr, anchorKey: hex(ak) });
  }

  if (act === 'logout') {
    const tk = readToken(req);
    if (tk) await redis.del('sundies:session:' + tk);
    res.setHeader('Set-Cookie', 'sid=; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=0');
    return ok({});
  }

  const me = await getSession(req);

  if (act === 'me') {
    if (!me) return ok({ guest: true });
    const reg = JSON.parse((await redis.get('acct:' + me)) || '{}');
    return ok({ address: me, anchorKey: reg.anchorKey || '', owner: me === ownerAddr() });
  }

  if (!me) return fail(401, 'Masuk dulu.');

  if (act === 'mean') {
    const reg = JSON.parse((await redis.get('acct:' + me)) || '{}');
    if (!reg.state) return fail(409, 'Akun ini belum punya Mean Data. Login ulang dengan Kode Cadangan.');
    const st = ratchetLoad(hexDecode(reg.state), 0, ZERO);
    const t = nowSec();
    const left = WINDOW - (t % WINDOW);
    return ok({ mean: hex(meanWide(st, t)), valid: left + WINDOW });
  }

  return fail(400, 'Aksi tidak dikenal.');
}
