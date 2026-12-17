import { ratchetNew, addressCreate, ratchetAnchorKey, shoelace, hex, hexDecode } from '../lib/sai288.js';
import { randomBytes } from 'crypto';
import { redis, getSession, readToken } from '../lib/config.js';

const ADDR_MSG = new TextEncoder().encode('SAI-288');
const MONTH = 2592000;
const ownerAddr = () => (process.env.OWNER_SAI288 || '').toLowerCase();
const ADDR = /^[0-9a-f]{72}$/;

function identity(seed) {
  const st = ratchetNew(seed, 0);
  const a = addressCreate(st, ADDR_MSG, 1, 1);
  if (!a) return null;
  return { address: hex(a), anchorKey: hex(ratchetAnchorKey(st)) };
}

const setCookie = (res, v, age) => res.setHeader('Set-Cookie', 'sid=' + v + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=' + age);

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
    await redis.set('acct:' + idn.address, JSON.stringify({ anchorKey: idn.anchorKey, created: Date.now() }));
    const token = randomBytes(24).toString('hex');
    await redis.set('sundies:session:' + token, idn.address, { ex: MONTH });
    setCookie(res, token, MONTH);
    return ok({ address: idn.address, anchorKey: idn.anchorKey, seed: hex(seed) });
  }

  if (act === 'login') {
    if (await limited(req, 'login', 20)) return fail(429, 'Terlalu banyak percobaan. Coba lagi nanti.');
    const seed = hexDecode(String(body.seed || ''));
    if (seed.length !== 36 || shoelace(seed) <= 0n) return fail(400, 'Seed tidak valid.');
    const idn = identity(seed);
    const reg = idn ? await redis.get('acct:' + idn.address) : null;
    if (!reg) return fail(401, 'Seed tidak dikenal.');
    const token = randomBytes(24).toString('hex');
    await redis.set('sundies:session:' + token, idn.address, { ex: MONTH });
    setCookie(res, token, MONTH);
    return ok({ address: idn.address, anchorKey: idn.anchorKey });
  }

  if (act === 'logout') {
    const tk = readToken(req);
    if (tk) await redis.del('sundies:session:' + tk);
    setCookie(res, '', 0);
    return ok({});
  }

  const me = await getSession(req);

  if (act === 'me') {
    if (!me) return ok({ guest: true });
    const reg = JSON.parse((await redis.get('acct:' + me)) || '{}');
    return ok({ address: me, anchorKey: reg.anchorKey || '', owner: me === ownerAddr() });
  }

  if (!me) return fail(401, 'Masuk dulu.');

  if (act === 'block' || act === 'unblock') {
    const a = String(body.address || '').trim().toLowerCase();
    if (!ADDR.test(a) || a === me) return fail(400, 'Alamat tidak valid.');
    if (act === 'block') await redis.sadd('blk:' + me, a);
    else await redis.srem('blk:' + me, a);
    return ok({});
  }

  if (act === 'blocklist') return ok({ list: await redis.smembers('blk:' + me) });

  return fail(400, 'Aksi tidak dikenal.');
}
