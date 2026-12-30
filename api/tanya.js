import { redis } from '../lib/config.js';

const PRICE = { a: 200000, b: 500000 };
const BASE = 'Kamu konsultan keamanan digital di Indonesia. Bahasa Indonesia sehari-hari, singkat, tanpa tanda bintang atau pagar. Tanyakan SATU hal per jawaban, lalu setelah cukup data beri analisa dan langkah berurutan. Hanya periksa akun dan perangkat milik klien sendiri. Jangan minta password, PIN, OTP, atau NIK. Jangan mengarang temuan. Kamu tidak bisa membuka HP atau akun klien, jadi pandu klien melihatnya sendiri. ';
const PACK = {
  a: BASE + 'Paket Email dan Identitas: cegah email bocor, akun sosmed yang datanya pernah bocor (masih dipakai atau sudah tidak), SMS iklan, telepon spam, dan penyalahgunaan identitas. Untuk akun yang tidak dipakai, sarankan hapus. Jangan menjanjikan spam bisa dihentikan total.',
  b: BASE + 'Paket Keamanan HP dan Pembayaran: tanyakan merek, model, versi sistem, pembaruan terakhir, root atau jailbreak, kunci layar, aplikasi dari luar toko resmi, dan cara bayar yang dipakai. Jelaskan enkripsi yang umum ada di perangkat itu dengan menyebut bahwa itu pengetahuan umum. Beri rating keamanan 1 sampai 10 dengan alasan, saran cara bayar per situasi, dan apakah HP layak ditahan atau diganti baru. Apple Pay belum tersedia di Indonesia, jangan sarankan sebagai pilihan di sini.'
};

async function breaches(email) {
  const r = await fetch('https://api.xposedornot.com/v1/breach-analytics?email=' + encodeURIComponent(email)).catch(() => null);
  if (!r) return 'pengecekan gagal';
  if (r.status === 404) return 'tidak ditemukan di sumber ini, bukan jaminan aman';
  if (!r.ok) return 'pengecekan gagal';
  const j = await r.json().catch(() => null);
  const list = (j && j.ExposedBreaches && j.ExposedBreaches.breaches_details) || [];
  return list.length ? list.slice(0, 10).map(b => b.breach + ' (' + b.xposed_date + '): ' + b.xposed_data).join(' | ') : 'tidak ditemukan di sumber ini, bukan jaminan aman';
}

async function ai(messages) {
  const hd = { 'Content-Type': 'application/json', Authorization: 'Bearer ' + process.env.GROQ_API_KEY };
  const list = await fetch('https://api.groq.com/openai/v1/models', { headers: hd }).then(x => x.json()).catch(() => ({}));
  const ids = (list.data || []).map(m => m.id);
  const models = ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'llama-3.1-8b-instant'].filter(m => !ids.length || ids.includes(m));
  let err = 'AI tidak merespons.';
  for (const model of models) {
    const r = await fetch('https://api.groq.com/openai/v1/chat/completions', { method: 'POST', headers: hd, body: JSON.stringify({ model, max_tokens: 1200, messages }) }).catch(() => null);
    if (!r || !r.ok) { err = 'AI error ' + (r ? r.status : 'jaringan'); continue; }
    const j = await r.json();
    const text = String(j.choices[0].message.content || '').replace(/<think>[\s\S]*?<\/think>/g, '').replace(/[*#]/g, '').trim();
    if (text) return { text };
  }
  return { err };
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const q = req.body || {};
  const pk = q.paket === 'b' ? 'b' : 'a';
  const rk = 'tanya:rl:' + String(req.headers['x-forwarded-for'] || 'x').split(',')[0];
  const n = await redis.incr(rk);
  if (n === 1) await redis.expire(rk, 3600);
  if (n > 60) return res.status(429).json({ error: 'Terlalu banyak pesan. Coba lagi satu jam lagi.' });
  const hist = (Array.isArray(q.history) ? q.history : []).slice(-20).filter(m => m && (m.role === 'user' || m.role === 'assistant')).map(m => ({ role: m.role, content: String(m.content).substring(0, 2000) }));
  const emails = Array.from(new Set(hist.filter(m => m.role === 'user').map(m => m.content).join(' ').match(/[^\s@,;]+@[^\s@,;]+\.[a-z]{2,}/gi) || [])).slice(0, 2);
  let system = PACK[pk] + ' Perangkat yang terbaca dari browser: ' + String(q.device || '').substring(0, 200) + '.';
  for (const e of emails) system += ' Hasil cek kebocoran ' + e + ': ' + await breaches(e) + '.';
  const msgs = [{ role: 'system', content: system }].concat(hist);
  if (q.report) msgs.push({ role: 'user', content: 'Buat laporan akhir dari percakapan ini: ringkasan, temuan, rating bila ada, dan rencana langkah berurutan. Jangan bertanya lagi.' });
  const out = await ai(msgs);
  if (out.err) return res.status(502).json({ error: out.err });
  let pay = null;
  if (q.report) {
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin,tether,ethereum&vs_currencies=idr').then(x => x.json()).catch(() => ({}));
    const coins = [['BTC', 'bitcoin', process.env.BTC_MAIN, 8], ['USDT (TRC20)', 'tether', process.env.USDT_TRC20, 2], ['ETH', 'ethereum', process.env.ETH_ADDR, 6]];
    pay = { idr: PRICE[pk], coins: coins.filter(c => c[2]).map(c => ({ sym: c[0], addr: c[2], amount: r[c[1]] && r[c[1]].idr ? (PRICE[pk] / r[c[1]].idr).toFixed(c[3]) : '' })) };
  }
  return res.status(200).json({ text: out.text, pay });
}
