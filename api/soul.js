import { createHash, randomBytes, scryptSync, timingSafeEqual, generateKeyPairSync, sign, verify } from 'crypto';
import { redis, getSession, readToken } from '../lib/config.js';

const PRICE = { soul: 200000, yi: 500000 };
const jget = async k => { const v = await redis.get(k); return v ? JSON.parse(v) : null; };
const jset = (k, v) => redis.set(k, JSON.stringify(v));
const d256 = s => createHash('sha256').update(createHash('sha256').update(s).digest()).digest();
const pwHash = (p, salt) => scryptSync(p, salt, 64).toString('hex');
const body4 = b => [b.i, b.t, b.prev, b.data, b.nonce].join('|');

async function addBlock(id, acc, data) {
  const chain = (await jget('soul:chain:' + id)) || [];
  const last = chain[chain.length - 1];
  const b = { i: last ? last.i + 1 : 0, t: Date.now(), prev: last ? last.hash : '0'.repeat(64), data, nonce: 0 };
  let h = d256(body4(b));
  while (h[0] !== 0x11) { b.nonce++; h = d256(body4(b)); }
  b.hash = h.toString('hex');
  b.sig = sign(null, h, acc.sk).toString('base64');
  chain.push(b);
  await jset('soul:chain:' + id, chain.slice(-100));
}

const chainOk = (chain, pk) => chain.every((b, n) => {
  const h = d256(body4(b));
  return h[0] === 0x11 && h.toString('hex') === b.hash && (n === 0 || b.prev === chain[n - 1].hash) && verify(null, h, pk, Buffer.from(b.sig, 'base64'));
});

async function start(res, id) {
  const tk = randomBytes(24).toString('hex');
  await redis.set('sundies:session:' + tk, id, { ex: 86400 });
  res.setHeader('Set-Cookie', 'sid=' + tk + '; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400');
}

async function rate() {
  const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=idr').then(x => x.json()).catch(() => null);
  return (r && r.bitcoin && r.bitcoin.idr) || Number(process.env.BTC_IDR) || 0;
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const q = req.body || {};
  const fail = (c, m) => res.status(c).json({ success: false, error: m });
  const ok = o => res.status(200).json(Object.assign({ success: true }, o));
  const name = String(q.name || '').trim().toLowerCase();
  const pass = String(q.pass || '');
  const ua = String(req.headers['user-agent'] || '').substring(0, 90);

  if (q.action === 'register' || q.action === 'login') {
    const rk = 'soul:rl:' + String(req.headers['x-forwarded-for'] || 'x').split(',')[0];
    const n = await redis.incr(rk);
    if (n === 1) await redis.expire(rk, 3600);
    if (n > 20) return fail(429, 'Terlalu banyak percobaan. Coba lagi nanti.');
  }

  if (q.action === 'register') {
    if (!/^[a-z0-9_]{4,24}$/.test(name) || pass.length < 10) return fail(400, 'Username 4-24 huruf atau angka, kata sandi minimal 10 karakter.');
    const id = randomBytes(16).toString('hex');
    if (!(await redis.set('soul:user:' + name, id, { nx: true }))) return fail(409, 'Username sudah dipakai.');
    const keys = generateKeyPairSync('ed448', { publicKeyEncoding: { type: 'spki', format: 'pem' }, privateKeyEncoding: { type: 'pkcs8', format: 'pem' } });
    const salt = randomBytes(16).toString('hex');
    const acc = { name, salt, hash: pwHash(pass, salt), pk: keys.publicKey, sk: keys.privateKey, paid: {} };
    await jset('soul:acc:' + id, acc);
    await addBlock(id, acc, 'Akun dibuat');
    return ok({});
  }

  if (q.action === 'login') {
    const id = await redis.get('soul:user:' + name);
    const acc = id ? await jget('soul:acc:' + id) : null;
    if (!acc || !timingSafeEqual(Buffer.from(pwHash(pass, acc.salt)), Buffer.from(acc.hash))) return fail(401, 'Username atau kata sandi salah.');
    await addBlock(id, acc, 'Login: ' + ua);
    await start(res, id);
    return ok({});
  }

  const id = await getSession(req);
  const acc = id ? await jget('soul:acc:' + id) : null;
  if (!acc) return fail(401, 'Belum login.');
  const save = () => jset('soul:acc:' + id, acc);

  if (q.action === 'logout') {
    await redis.del('sundies:session:' + readToken(req));
    return ok({});
  }

  if (q.action === 'me') {
    let chain = (await jget('soul:chain:' + id)) || [];
    if (!chain.length || Date.now() - chain[chain.length - 1].t > 1200000) {
      await addBlock(id, acc, 'Akun dibuka: ' + ua);
      chain = await jget('soul:chain:' + id);
    }
    return ok({ name: acc.name, device: acc.device || null, paid: acc.name === process.env.OWNER_USER ? { soul: true, yi: true } : acc.paid, pk: acc.pk, valid: chainOk(chain, acc.pk), chain: chain.slice(-15).reverse() });
  }

  if (q.action === 'change') {
    if (name && name !== acc.name) {
      if (!/^[a-z0-9_]{4,24}$/.test(name)) return fail(400, 'Username tidak valid.');
      if (!(await redis.set('soul:user:' + name, id, { nx: true }))) return fail(409, 'Username sudah dipakai.');
      await redis.del('soul:user:' + acc.name);
      acc.name = name;
    }
    if (pass) {
      if (pass.length < 10) return fail(400, 'Kata sandi minimal 10 karakter.');
      acc.hash = pwHash(pass, acc.salt);
    }
    await save();
    await addBlock(id, acc, 'Profil diubah');
    return ok({});
  }

  if (q.action === 'buy') {
    const idr = PRICE[q.pkg];
    const kurs = await rate();
    if (!idr || !kurs || !process.env.BTC_MAIN) return fail(500, 'Pembayaran belum siap.');
    let sat = 0;
    for (let n = 0; n < 20 && !sat; n++) {
      const s = Math.ceil(idr / kurs * 1e8) + 1 + Math.floor(Math.random() * 999);
      if (await redis.set('soul:sat:' + s, id, { nx: true, ex: 259200 })) sat = s;
    }
    acc.order = { pkg: q.pkg, sat, ts: Date.now() };
    await save();
    return ok({ sat, btc: process.env.BTC_MAIN });
  }

  if (q.action === 'check') {
    const o = acc.order;
    if (!o) return ok({ paid: false });
    const txs = await fetch('https://blockstream.info/api/address/' + process.env.BTC_MAIN + '/txs').then(x => x.json()).catch(() => []);
    for (const tx of txs) {
      if (!tx.status.confirmed || tx.status.block_time * 1000 < o.ts - 600000) continue;
      const got = tx.vout.filter(v => v.scriptpubkey_address === process.env.BTC_MAIN).reduce((a, v) => a + v.value, 0);
      if (got !== o.sat || !(await redis.set('soul:tx:' + tx.txid, id, { nx: true }))) continue;
      acc.paid[o.pkg] = true;
      delete acc.order;
      await save();
      await addBlock(id, acc, 'Pembayaran ' + o.pkg + ' terverifikasi');
      return ok({ paid: true });
    }
    return ok({ paid: false });
  }

  if (q.action === 'device') {
    if (!acc.paid.soul && acc.name !== process.env.OWNER_USER) return fail(402, 'SoulCrypt belum dibayar.');
    const d = q.info || {};
    const os = String(d.os || '');
    const ver = parseInt(d.ver, 10) || 0;
    const months = Math.max(0, parseInt(d.months, 10) || 0);
    let score = 10;
    const why = [];
    const cut = (n, t) => { score -= n; why.push(t); };
    if (d.root === 'ya') cut(4, 'Perangkat di-root atau jailbreak.');
    if (d.root === 'tahu') cut(1, 'Status root tidak diketahui.');
    const old = os === 'Android' ? ver > 0 && ver <= 11 : os === 'iOS' && ver > 0 && ver <= 15;
    const mid = os === 'Android' ? ver === 12 || ver === 13 : os === 'iOS' && ver === 16;
    if (old) cut(3, os + ' ' + ver + ' sudah lama.');
    if (mid) cut(1.5, os + ' ' + ver + ' mulai tertinggal.');
    if (!ver) cut(1, 'Versi sistem tidak terbaca.');
    if (d.apps === 'ada') cut(2, 'Ada aplikasi tak dikenal yang belum dihapus.');
    if (d.apps === 'dihapus') cut(0.5, 'Pernah memasang aplikasi tak dikenal.');
    if (d.lock === 'tidak') cut(2, 'Tidak memakai kunci layar.');
    if (months > 48) cut(2, 'Dipakai lebih dari 4 tahun.');
    else if (months > 30) cut(1, 'Dipakai lebih dari 2,5 tahun.');
    score = Math.max(1, Math.round(score));
    const replace = old || months >= 60 ? 'Segera, dalam 0 sampai 3 bulan' : mid || months >= 36 ? 'Dalam 6 sampai 12 bulan' : 'Masih layak 12 sampai 24 bulan';
    let text = '';
    const key = process.env.GROQ_API_KEY;
    if (key) {
      const hd = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key };
      const list = await fetch('https://api.groq.com/openai/v1/models', { headers: hd }).then(x => x.json()).catch(() => ({}));
      const ids = (list.data || []).map(m => m.id);
      const model = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'].find(m => ids.includes(m)) || ids.find(i => !/whisper|guard|tts/i.test(i));
      const ask = 'Jelaskan dalam bahasa Indonesia sederhana, maksimal 5 langkah, hanya dari data ini, tanpa tanda bintang atau pagar. Rating ' + score + '/10. ' + why.join(' ') + ' Perkiraan ganti: ' + replace + '.';
      const j = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: hd, body: JSON.stringify({ model, max_tokens: 900, messages: [{ role: 'user', content: ask }] }) }).then(x => x.json()).catch(() => null);
      text = (j && j.choices && j.choices[0].message.content) || '';
    }
    acc.device = { info: { os, ver, months, root: d.root, apps: d.apps, lock: d.lock }, score, why, replace, text, t: Date.now() };
    await save();
    await addBlock(id, acc, 'Analisa perangkat: ' + score + '/10');
    return ok({ device: acc.device });
  }

  const has = k => !!acc.paid[k] || acc.name === process.env.OWNER_USER;
  if (q.action.startsWith('vault_')) {
    const vault = (await jget('soul:vault:' + id)) || {};
    const label = String(q.label || '').trim().substring(0, 30);
    if (q.action === 'vault_save') {
      const blob = String(q.blob || '');
      if (!label || !/^V1\.[A-Za-z0-9+\/=]+$/.test(blob) || blob.length > 8000) return fail(400, 'Data tidak valid atau terlalu panjang.');
      if (!(label in vault) && Object.keys(vault).length >= 3 && !has('soul')) return fail(402, 'Lebih dari 3 entri perlu SoulCrypt.');
      vault[label] = { blob, t: Date.now() };
      await jset('soul:vault:' + id, vault);
      await addBlock(id, acc, 'Enkripsi: ' + label);
    }
    if (q.action === 'vault_del') {
      delete vault[label];
      await jset('soul:vault:' + id, vault);
      await addBlock(id, acc, 'Hapus: ' + label);
    }
    return ok({ vault });
  }

  if (q.action === 'sign') {
    if (!has('yi')) return fail(402, 'YiCrypt belum dibayar.');
    const hash = d256(String(q.text || '').substring(0, 10000));
    const token = 'ED1.' + sign(null, hash, acc.sk).toString('base64') + '.' + Buffer.from(acc.pk).toString('base64');
    await addBlock(id, acc, 'Tanda tangan: ' + hash.toString('hex').substring(0, 16));
    return ok({ token });
  }

  if (q.action === 'verify') {
    const p = String(q.token || '').trim().split('.');
    let valid = false;
    let mine = false;
    try {
      const pk = Buffer.from(p[2], 'base64').toString();
      valid = p[0] === 'ED1' && verify(null, d256(String(q.text || '').substring(0, 10000)), pk, Buffer.from(p[1], 'base64'));
      mine = pk === acc.pk;
    } catch (e) {
      valid = false;
    }
    return ok({ valid, mine, pk: valid ? d256(Buffer.from(p[2], 'base64')).toString('hex').substring(0, 16) : '' });
  }

  return fail(400, 'Aksi tidak dikenal.');
}
