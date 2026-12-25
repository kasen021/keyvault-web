import { redis, withAuth, getSession, genId } from '../lib/config.js';
import tls from 'tls';
import { timingSafeEqual } from 'crypto';
import SAMAR_SRC from '../lib/samar-src.js';

const SERVICES = {
  aktivitas: { name: 'Aktivitas Baru', price: 40000, ready: true, includes: ['aktivitas'] },
  gosip: { name: 'Gosip', price: 25000, ready: true, includes: ['gosip'] },
  cryptanalysis: { name: 'Cryptanalysis', price: 80000, ready: true, includes: ['cryptanalysis'] },
  pribadi: { name: 'Paket Entry Pribadi', price: 55000, ready: false, bundle: true, includes: ['aktivitas', 'gosip'] },
  lengkap: { name: 'Paket Entry Lengkap', price: 120000, ready: false, bundle: true, includes: ['aktivitas', 'gosip', 'cryptanalysis'] }
};
const DAY = 86400000;
const ADDR = /^[0-9a-f]{72}$/;
const ownerAddr = () => (process.env.OWNER_SAI288 || '').toLowerCase();
const jget = async (k, d) => { const v = await redis.get(k); return v ? JSON.parse(v) : d; };
const jset = (k, v) => redis.set(k, JSON.stringify(v));
const pairKey = (a, b) => 'dm:' + [a, b].sort().join(':');

async function rate() {
  try {
    const c = new AbortController();
    const t = setTimeout(() => c.abort(), 4000);
    const r = await fetch('https://api.coingecko.com/api/v3/simple/price?ids=bitcoin&vs_currencies=idr', { signal: c.signal });
    clearTimeout(t);
    const j = await r.json();
    if (j.bitcoin && j.bitcoin.idr) return j.bitcoin.idr;
  } catch (e) {
    return Number(process.env.BTC_IDR) || 0;
  }
  return Number(process.env.BTC_IDR) || 0;
}

const shape = (o, forOwner) => ({
  id: o.id, service: o.service, name: o.name, price: o.price, status: o.status, sat: o.sat, btc: o.btc, ts: o.ts,
  paidAt: o.paidAt || 0, seen: !!o.seen, incl: (SERVICES[o.service] || { includes: [] }).includes, manual: !!o.manual, hasResult: !!o.result,
  result: (forOwner || o.status === 'lunas') ? (o.result || '') : '',
  buyer: forOwner ? o.addr : undefined
});

async function entitled(me, service) {
  const ids = await jget('konsul:orders:' + me, []);
  for (const id of ids) {
    const o = await jget('konsul:order:' + id, null);
    if (!o || o.status !== 'lunas' || Date.now() - o.paidAt >= DAY) continue;
    const s = SERVICES[o.service];
    if (s && s.includes.includes(service)) return true;
  }
  return false;
}

function publicServices() {
  const out = {};
  for (const k of Object.keys(SERVICES)) {
    const s = SERVICES[k];
    out[k] = Object.assign({}, s, { ready: s.includes.every(x => SERVICES[x].ready) });
  }
  return out;
}

const PLAIN = 'Tulis dalam bahasa Indonesia sehari-hari yang sederhana, kalimat pendek, tanpa istilah teknis yang tidak perlu dan tanpa kata asing bila ada padanan Indonesia. Langsung ke inti. Tanpa puisi, tanpa kiasan, tanpa tawaran, tanpa pertanyaan balik, tanpa tanda pagar atau huruf tebal.';
const DATA_ONLY = ' Aturan wajib: setiap kalimat harus menyebut data yang diberikan (nama akun, angka, atau isian). Jangan menambah temuan yang tidak ada di data. Kalau suatu hal tidak ada datanya, tulis satu baris "Belum ada data: ..." lalu jangan membahasnya lagi. Jangan pernah menyatakan akun aman, baik, atau terlindungi; kalau tidak ada temuan, tulis hanya "Belum ada masalah dari data yang diisi". Dilarang memberi saran umum yang tidak terkait data. Kamu tidak bisa membuka akun siapa pun. Jika data berisi bagian Diagnosis dan Dalil, pakai kesimpulan dan dalil itu apa adanya, jelaskan dengan bahasa sederhana, dan jangan mengubah kesimpulannya.';
const PROMPTS = {
  aktivitas: PLAIN + ' Kamu menyusun ringkasan dan balasan untuk layanan Aktivitas Baru. Kamu menerima temuan hasil pemeriksaan yang sudah dihitung oleh aturan, hasil cek kebocoran email, dan catatan. Tugasmu hanya merangkum dan menulis balasan.' + DATA_ONLY + ' Susun: Jawaban atas keluhan (2 sampai 4 kalimat yang menyebut detail keluhan: platform, waktu, kejadian). Temuan dari data (hanya yang ada). Yang harus dilakukan dulu (maksimal 5 langkah berurutan, sebut akunnya). Draf balasan untuk klien (maksimal 5 kalimat). Jika tidak ada keluhan yang ditulis, lewati bagian pertama.',
  gosip: PLAIN + ' Kamu menulis balasan untuk klien layanan Gosip. Kamu menerima hasil hitungan batas anggota dan jeda yang sudah dihitung. Pakai angka itu apa adanya dan jangan membuat angka lain. Layanan masih pre-order, jangan menjanjikan fitur yang belum ada. Tulis balasan maksimal 5 kalimat yang menyebut jeda dan batas anggota, dan jelaskan alasannya dalam satu kalimat.',
  ringkas: PLAIN + ' Kamu merangkum percakapan pemilik layanan dengan klien. Pakai kata-kata klien dan jangan menambah hal yang tidak disebut. Keluarkan persis urutan ini: Masalah klien (maksimal 3 kalimat). Layanan yang cocok (satu dari Aktivitas Baru, Gosip, Cryptanalysis, dengan alasan satu kalimat). Data yang sudah ada. Data yang belum ada dan harus diminta. Langkah berikutnya untuk pemilik (maksimal 3).',
  cryptanalysis: 'Kamu analis kriptografi dan keamanan sistem. Boleh memakai istilah teknis. SAI-288 adalah algoritma Ratchet, bukan hash, dan tidak dipakai untuk enkripsi. Tanpa puisi, tanpa kiasan, tanpa tawaran, tanpa pertanyaan balik, tanpa tanda pagar atau huruf tebal. Susun jawaban: 1) Deskripsi singkat sistem. 2) Rating Keamanan X/10 dan alasannya. 3) Diagnosa kriptografi dan semua jenis kriptografi yang dipakai. 4) Bug atau kelemahan kode bila sumber kode tersedia, sebut lokasinya. 5) Saran keamanan berurutan. Hanya baca dan analisa, jangan menulis ulang kode. Untuk tautan media sosial dan email, jelaskan kriptografi yang melindungi sambungan dan pengiriman (TLS, sandi, HSTS, MTA-STS, DNSSEC) dari data terukur, lalu enkripsi isi pesan di platform itu dari pengetahuan umum dengan keterangan perlu dicek di pengumuman resmi terbaru. Jika ada hasil pemindaian pasif dengan skor, pakai skor itu sebagai Rating Keamanan dan jangan menghitung ulang; tambahkan diagnosa kriptografi (TLS, sandi, hash, penyimpanan kunci) hanya dari data yang ada. Jika yang diberikan adalah nama aplikasi terkenal tanpa kode, jawab dari pengetahuan umum dan beri label "pengetahuan umum, belum diverifikasi terhadap versi terbaru"; jangan menyebut nomor CVE kecuali kamu yakin, kalau ragu tulis "perlu dicek di database CVE". Jangan menebak hal yang tidak terlihat dari bahan yang diberikan, sebut bahan apa yang kurang.',
  client: PLAIN + ' Kamu membantu klien layanan Aktivitas Baru memahami dan merapikan hasil pemeriksaan akunnya sendiri. Kamu menerima hasil pemeriksaan (jika ada) dan catatan klien.' + DATA_ONLY + ' Jangan minta password. Susun: Jawaban atas keluhanmu (2 sampai 4 kalimat yang menyebut detail yang kamu tulis). Yang paling mendesak (maksimal 3 langkah berurutan, sebut akunnya). Yang bisa menyusul.'
};

async function breachLookup(email) {
  const hk = process.env.HIBP_KEY;
  if (hk) {
    const r = await fetch('https://haveibeenpwned.com/api/v3/breachedaccount/' + encodeURIComponent(email) + '?truncateResponse=false', { headers: { 'hibp-api-key': hk, 'user-agent': 'crypto-consultant' } }).catch(() => null);
    if (!r) return { error: 'Layanan pengecekan tidak bisa dihubungi.' };
    if (r.status === 404) return { breaches: [] };
    if (!r.ok) return { error: 'Layanan pengecekan menolak permintaan (' + r.status + ').' };
    const j = await r.json();
    return { breaches: j.map(b => ({ name: b.Name, date: b.BreachDate, data: b.DataClasses })) };
  }
  const r = await fetch('https://api.xposedornot.com/v1/check-email/' + encodeURIComponent(email), { headers: { 'user-agent': 'crypto-consultant' } }).catch(() => null);
  if (!r) return { error: 'Layanan pengecekan tidak bisa dihubungi.' };
  if (r.status === 404) return { breaches: [] };
  if (r.status === 429) return { error: 'Layanan pengecekan sedang dibatasi. Coba lagi beberapa menit lagi.' };
  if (!r.ok) return { error: 'Layanan pengecekan menolak permintaan (' + r.status + ').' };
  const j = await r.json().catch(() => ({}));
  const flat = [].concat.apply([], Array.isArray(j.breaches) ? j.breaches : []);
  return { breaches: flat.filter(x => typeof x === 'string').map(n => ({ name: n, date: '', data: [] })) };
}

let MODELS = { at: 0, list: [] };

async function pickModels(key) {
  if (Date.now() - MODELS.at < 600000 && MODELS.list.length) return MODELS.list;
  const r = await fetch('https://api.groq.com/openai/v1/models', { headers: { Authorization: 'Bearer ' + key }, signal: AbortSignal.timeout(6000) }).catch(() => null);
  const ids = r && r.ok ? ((await r.json().catch(() => ({}))).data || []).map(m => m.id) : [];
  const bad = /whisper|guard|tts|embed|playai|orpheus|distil/i;
  const pref = [process.env.GROQ_MODEL, 'openai/gpt-oss-120b', 'llama-3.3-70b-versatile', 'qwen/qwen3-32b', 'openai/gpt-oss-20b', 'llama-3.1-8b-instant'].filter(Boolean);
  const list = pref.filter(m => !ids.length || ids.includes(m));
  ids.filter(i => !bad.test(i) && !list.includes(i)).slice(0, 3).forEach(i => list.push(i));
  MODELS = { at: Date.now(), list: list.length ? list : pref };
  return MODELS.list;
}

async function groq(system, messages) {
  const key = process.env.GROQ_API_KEY;
  if (!key) return { error: 'GROQ_API_KEY belum diatur.' };
  const models = await pickModels(key);
  let msgs = messages;
  let last = 'AI tidak merespons.';
  for (let pass = 0; pass < 2; pass++) {
    for (const model of models) {
      const r = await fetch('https://api.groq.com/openai/v1/chat/completions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Authorization': 'Bearer ' + key },
        body: JSON.stringify({ model, max_tokens: 1500, messages: [{ role: 'system', content: system }].concat(msgs) }),
        signal: AbortSignal.timeout(20000)
      }).catch(() => null);
      if (!r) { last = 'Gagal menghubungi layanan AI.'; continue; }
      if (!r.ok) {
        const t = await r.text().catch(() => '');
        last = 'AI error ' + r.status + ' (' + model + '): ' + t.substring(0, 160);
        continue;
      }
      const j = await r.json();
      const c = (j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '';
      const text = c.replace(/<think>[\s\S]*?<\/think>/g, '').replace(/^#{1,6}\s*/gm, '').replace(/\*\*/g, '').trim();
      if (text) return { text };
      last = 'AI mengembalikan jawaban kosong.';
    }
    msgs = messages.map(m => { const c = String(m.content); return { role: m.role, content: c.length > 9000 ? c.substring(0, 7000) + '\n...\n' + c.slice(-2000) : c }; });
  }
  return { error: last };
}

const cleanHist = h => (Array.isArray(h) ? h : []).slice(-10)
  .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
  .map(m => ({ role: m.role, content: m.content.substring(0, 6000) }));

const SECRET_PATTERNS = [
  ['kunci akses AWS', /AKIA[0-9A-Z]{16}/, 3],
  ['kunci privat', /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/, 3],
  ['token GitHub', /gh[pousr]_[A-Za-z0-9]{36,}/, 3],
  ['kunci API Stripe', /sk_live_[0-9a-zA-Z]{20,}/, 3],
  ['kunci API Google', /AIza[0-9A-Za-z_-]{35}/, 3],
  ['token Slack', /xox[baprs]-[0-9A-Za-z-]{10,}/, 3],
  ['password atau kunci tertulis di kode', /(?:password|passwd|secret|api[_-]?key)\s*[:=]\s*['"][^'"\s]{6,}['"]/i, 2]
];

function secretScan(path, body) {
  const out = [];
  for (const [name, re, lv] of SECRET_PATTERNS) {
    const m = re.exec(body);
    if (m) {
      const line = body.substring(0, m.index).split('\n').length;
      out.push({ lv, t: name + ' terlihat di ' + path + ' baris ' + line + '. Cabut dan ganti kuncinya, lalu bersihkan dari riwayat git.' });
    }
  }
  return out;
}

function blockedHost(h) {
  return /^(localhost|0\.0\.0\.0)$/i.test(h) || /^127\./.test(h) || /^10\./.test(h) || /^192\.168\./.test(h) || /^172\.(1[6-9]|2\d|3[01])\./.test(h) || /^169\.254\./.test(h) || /\.(internal|local)$/i.test(h) || h.includes(':');
}

function tlsInfo(host) {
  return new Promise(res => {
    const s = tls.connect({ host, port: 443, servername: host, timeout: 6000 }, () => {
      const c = s.getPeerCertificate();
      const out = {
        protocol: s.getProtocol(),
        cipher: (s.getCipher() || {}).name || '',
        issuer: (c && c.issuer && (c.issuer.O || c.issuer.CN)) || '',
        validTo: c && c.valid_to ? new Date(c.valid_to).getTime() : 0,
        authorized: s.authorized,
        reason: s.authorizationError ? String(s.authorizationError) : ''
      };
      s.end();
      res(out);
    });
    s.on('error', e => res({ error: e.message }));
    s.on('timeout', () => { s.destroy(); res({ error: 'waktu habis' }); });
  });
}

const LVN = ['', 'rendah', 'sedang', 'tinggi'];
const sortF = F => F.slice().sort((a, b) => b.lv - a.lv);
const listF = F => sortF(F).map((f, i) => (i + 1) + '. [' + LVN[f.lv] + '] ' + f.t).join('\n');

async function scanGithub(u) {
  const parts = u.pathname.split('/').filter(Boolean);
  if (parts.length < 2) return { error: 'Tautan GitHub harus berisi pemilik dan nama repositori.' };
  const owner = parts[0];
  const repo = parts[1].replace(/\.git$/, '');
  const hd = { 'user-agent': 'crypto-consultant', accept: 'application/vnd.github+json' };
  if (process.env.GITHUB_TOKEN) hd.authorization = 'Bearer ' + process.env.GITHUB_TOKEN;
  const ri = await fetch('https://api.github.com/repos/' + owner + '/' + repo, { headers: hd }).catch(() => null);
  if (!ri) return { error: 'GitHub tidak bisa dihubungi.' };
  if (ri.status === 404) return { error: 'Repositori tidak ditemukan atau privat.' };
  if (ri.status === 403) return { error: 'Batas GitHub tercapai. Isi GITHUB_TOKEN di Vercel lalu coba lagi.' };
  if (!ri.ok) return { error: 'GitHub menolak permintaan (' + ri.status + ').' };
  const info = await ri.json();
  const branch = parts[2] === 'tree' && parts[3] ? parts[3] : info.default_branch;
  const tr = await fetch('https://api.github.com/repos/' + owner + '/' + repo + '/git/trees/' + encodeURIComponent(branch) + '?recursive=1', { headers: hd }).catch(() => null);
  if (!tr || !tr.ok) return { error: 'Daftar berkas repositori tidak bisa dibaca.' };
  const tj = await tr.json();
  const files = (tj.tree || []).filter(x => x.type === 'blob' && x.size < 60000 && !/(^|\/)(node_modules|vendor|dist|build|\.next|\.git)\//.test(x.path) && !/\.(png|jpe?g|gif|svg|ico|woff2?|ttf|eot|mp4|mp3|pdf|zip|lock|map)$/i.test(x.path) && !/\.min\.js$/i.test(x.path) && !/(package-lock|yarn\.lock|pnpm-lock)/.test(x.path));
  const rank = p => {
    let s = 0;
    if (/auth|login|session|token|crypto|secret|key|passw|jwt|oauth|sign|encrypt|hash/i.test(p)) s += 5;
    if (/api|route|server|middleware|handler|controller/i.test(p)) s += 3;
    if (/(^|\/)(package\.json|requirements\.txt|cargo\.toml|go\.mod|dockerfile|vercel\.json|next\.config|\.env\.example|docker-compose)/i.test(p)) s += 4;
    if (/\.(js|ts|tsx|jsx|py|rs|go|java|php|rb|c|cpp|cs|kt|swift|sol)$/i.test(p)) s += 2;
    if (/test|spec|example|docs?\//i.test(p)) s -= 2;
    return s;
  };
  const picked = files.map(f => ({ f, s: rank(f.path) })).filter(x => x.s > 0).sort((a, b) => b.s - a.s).slice(0, 14);
  const F = [];
  const chunks = [];
  let used = 0;
  for (const { f } of picked) {
    if (used > 22000) break;
    const rr = await fetch('https://raw.githubusercontent.com/' + owner + '/' + repo + '/' + branch + '/' + f.path.split('/').map(encodeURIComponent).join('/')).catch(() => null);
    if (!rr || !rr.ok) continue;
    const body = (await rr.text()).substring(0, 5000);
    used += body.length;
    secretScan(f.path, body).forEach(x => F.push(x));
    chunks.push('=== ' + f.path + ' ===\n' + body);
  }
  const summary = 'Pemindaian repositori ' + owner + '/' + repo + ' (aturan, bukan AI): ' + chunks.length + ' berkas dibaca dari ' + files.length + '. ' + (F.length ? F.length + ' temuan rahasia:\n' + listF(F) : 'Tidak ada pola rahasia di berkas yang dibaca.');
  const text = summary + '\n\nBahasa utama: ' + (info.language || '-') + '. Cabang: ' + branch + '. Deskripsi: ' + (info.description || '-') + '\nDaftar berkas (sebagian):\n' + files.slice(0, 120).map(x => x.path).join('\n') + '\n\nIsi berkas terpilih:\n' + chunks.join('\n\n');
  return { text, summary };
}

async function scanSite(u) {
  const r = await fetch(u.href, { redirect: 'follow', signal: AbortSignal.timeout(9000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; crypto-consultant-scan)' } }).catch(() => null);
  if (!r) return { error: 'Situs tidak bisa dijangkau.' };
  const fin = new URL(r.url);
  if (blockedHost(fin.hostname)) return { error: 'Alamat tujuan tidak boleh dipindai.' };
  const html = (await r.text().catch(() => '')).substring(0, 120000);
  const F = [];
  let score = 10;
  const bad = (lv, pen, t) => { F.push({ lv, t }); score -= pen; };
  const hd = k => r.headers.get(k) || '';
  const https = fin.protocol === 'https:';
  if (!https) bad(3, 3, 'Situs tidak memakai HTTPS, jadi data pengunjung bisa disadap.');
  if (https && !hd('strict-transport-security')) bad(2, 1, 'Tidak ada HSTS. Browser tidak dipaksa selalu memakai HTTPS.');
  const csp = hd('content-security-policy');
  if (!csp) bad(2, 1, 'Tidak ada Content-Security-Policy. Skrip sisipan lebih mudah dijalankan penyerang.');
  if (!hd('x-frame-options') && !/frame-ancestors/i.test(csp)) bad(1, 0.5, 'Halaman bisa dibingkai situs lain (risiko clickjacking).');
  if (!/nosniff/i.test(hd('x-content-type-options'))) bad(1, 0.5, 'Tidak ada X-Content-Type-Options nosniff.');
  if (!hd('referrer-policy')) bad(1, 0.25, 'Tidak ada Referrer-Policy.');
  const sv = hd('server');
  const xp = hd('x-powered-by');
  if (xp || /\d/.test(sv)) bad(1, 0.5, 'Server membuka informasi perangkat lunak: ' + [sv, xp].filter(Boolean).join(', ') + '.');
  const cookies = r.headers.getSetCookie ? r.headers.getSetCookie() : [];
  let cb = 0;
  cookies.forEach(c => {
    const miss = [];
    if (!/;\s*secure/i.test(c)) miss.push('Secure');
    if (!/;\s*httponly/i.test(c)) miss.push('HttpOnly');
    if (!/;\s*samesite/i.test(c)) miss.push('SameSite');
    if (miss.length) { cb++; F.push({ lv: 2, t: 'Cookie ' + c.split('=')[0] + ' tanpa ' + miss.join(', ') + '.' }); }
  });
  if (cb) score -= Math.min(1.5, cb * 0.5);
  const ext = html.match(/<script[^>]+src=["']https?:\/\/[^"']+["'][^>]*>/gi) || [];
  const noSri = ext.filter(s => !/integrity=/i.test(s)).length;
  if (noSri) bad(1, 0.5, noSri + ' skrip dari luar dimuat tanpa Subresource Integrity.');
  if (https && /(?:src|href|action)=["']http:\/\/[^"']+/i.test(html)) bad(2, 1, 'Ada sumber daya yang dimuat lewat http di halaman https (mixed content).');
  let ti = null;
  if (https) {
    ti = await tlsInfo(fin.hostname);
    if (ti.error) bad(2, 1, 'Sambungan TLS tidak bisa diperiksa: ' + ti.error + '.');
    else {
      if (!ti.authorized) bad(3, 3, 'Sertifikat tidak tepercaya: ' + ti.reason + '.');
      if (/^TLSv1(\.0|\.1)?$/.test(ti.protocol || '')) bad(3, 2, 'Protokol ' + ti.protocol + ' sudah usang.');
      const days = ti.validTo ? Math.floor((ti.validTo - Date.now()) / 86400000) : null;
      if (days !== null && days < 14) bad(2, 1, 'Sertifikat habis dalam ' + days + ' hari.');
    }
  }
  const sec = await fetch(fin.origin + '/.well-known/security.txt', { signal: AbortSignal.timeout(5000) }).catch(() => null);
  if (!sec || !sec.ok) F.push({ lv: 1, t: 'Tidak ada security.txt untuk pelaporan celah.' });
  score = Math.max(1, Math.round(score * 10) / 10);
  const summary = 'Pemindaian pasif situs (aturan, bukan AI) untuk ' + fin.href + ': skor ' + score + '/10.\n' + (F.length ? listF(F) : 'Tidak ada temuan.');
  const facts = 'Fakta: HTTPS ' + (https ? 'ya' : 'tidak') + '; TLS ' + (ti && !ti.error ? ti.protocol + ', sandi ' + ti.cipher + ', penerbit ' + ti.issuer : '-') + '; HSTS ' + (hd('strict-transport-security') ? 'ada' : 'tidak ada') + '; CSP ' + (csp ? 'ada' : 'tidak ada') + '; server ' + (sv || '-') + '.';
  return { text: summary + '\n' + facts + '\n\nCuplikan HTML:\n' + html.substring(0, 6000), summary };
}

async function scanTarget(raw) {
  let u;
  try { u = new URL(raw); } catch (e) { return { error: 'URL tidak valid.' }; }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return { error: 'URL harus http atau https.' };
  if (blockedHost(u.hostname)) return { error: 'Alamat itu tidak boleh dipindai.' };
  if (u.hostname === 'github.com' || u.hostname === 'www.github.com') return scanGithub(u);
  return scanSite(u);
}

async function doh(name, type) {
  const r = await fetch('https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(name) + '&type=' + type, { headers: { accept: 'application/dns-json' }, signal: AbortSignal.timeout(6000) }).catch(() => null);
  if (!r || !r.ok) return null;
  return r.json().catch(() => null);
}
const txt = d => (d && d.Answer ? d.Answer.filter(a => a.type === 16).map(a => String(a.data).replace(/^"|"$/g, '').replace(/"\s*"/g, '')) : []);

async function domainRating(domain) {
  const [mx, tx, dm, ms, tr] = await Promise.all([doh(domain, 'MX'), doh(domain, 'TXT'), doh('_dmarc.' + domain, 'TXT'), doh('_mta-sts.' + domain, 'TXT'), doh('_smtp._tls.' + domain, 'TXT')]);
  if (!mx) return null;
  const mxs = (mx.Answer || []).filter(a => a.type === 15).map(a => String(a.data).split(' ').pop().replace(/\.$/, '').toLowerCase());
  const j = mxs.join(' ');
  const provider = /google/.test(j) ? 'Google' : /outlook|microsoft/.test(j) ? 'Microsoft' : /zoho/.test(j) ? 'Zoho' : /yahoo/.test(j) ? 'Yahoo' : (mxs[0] || '');
  const notes = [];
  const advice = [];
  let score = 0;
  if (mxs.length) { score += 1; notes.push('MX: ada' + (provider ? ' (' + provider + ')' : '') + '.'); } else notes.push('MX: tidak ada. Domain ini tidak menerima email.');
  const spf = txt(tx).find(x => /^v=spf1/i.test(x));
  if (!spf) { notes.push('SPF: tidak ada.'); advice.push('Pasang record SPF supaya email dari domain ini sulit dipalsukan.'); }
  else if (/-all\b/.test(spf)) { score += 2; notes.push('SPF: ketat (-all).'); }
  else if (/~all\b/.test(spf)) { score += 1.5; notes.push('SPF: sedang (~all).'); advice.push('Ubah SPF dari ~all ke -all bila semua pengirim sudah terdaftar.'); }
  else { score += 0.5; notes.push('SPF: longgar.'); advice.push('Perketat SPF dengan akhiran -all.'); }
  const dmarc = txt(dm).find(x => /^v=DMARC1/i.test(x));
  const pol = dmarc ? ((dmarc.match(/;\s*p=(\w+)/i) || [])[1] || '').toLowerCase() : '';
  if (!dmarc) { notes.push('DMARC: tidak ada.'); advice.push('Pasang DMARC dengan kebijakan quarantine atau reject.'); }
  else if (pol === 'reject') { score += 3; notes.push('DMARC: reject (ketat).'); }
  else if (pol === 'quarantine') { score += 2; notes.push('DMARC: quarantine.'); advice.push('Naikkan DMARC ke reject setelah laporan bersih.'); }
  else { score += 1; notes.push('DMARC: ' + (pol || 'tidak jelas') + ' (hanya memantau).'); advice.push('Naikkan kebijakan DMARC dari none ke quarantine atau reject.'); }
  const sts = txt(ms).find(x => /^v=STSv1/i.test(x));
  if (!sts) { notes.push('MTA-STS: tidak ada.'); advice.push('Aktifkan MTA-STS agar pengiriman email antar server wajib terenkripsi TLS.'); }
  else {
    const pr = await fetch('https://mta-sts.' + domain + '/.well-known/mta-sts.txt', { signal: AbortSignal.timeout(5000) }).catch(() => null);
    const body = pr && pr.ok ? await pr.text().catch(() => '') : '';
    const mode = (body.match(/mode:\s*(\w+)/i) || [])[1] || '';
    if (/enforce/i.test(mode)) { score += 2; notes.push('MTA-STS: mode enforce.'); }
    else if (/testing/i.test(mode)) { score += 1; notes.push('MTA-STS: mode testing.'); advice.push('Ubah MTA-STS ke mode enforce.'); }
    else { score += 1; notes.push('MTA-STS: ada, kebijakannya tidak terbaca.'); }
  }
  if (mx.AD === true) { score += 1.5; notes.push('DNSSEC: aktif.'); } else { notes.push('DNSSEC: tidak aktif.'); advice.push('Aktifkan DNSSEC di pendaftar domain.'); }
  if (txt(tr).some(x => /^v=TLSRPTv1/i.test(x))) { score += 0.5; notes.push('TLS-RPT: ada.'); } else notes.push('TLS-RPT: tidak ada.');
  if (['Google', 'Microsoft', 'Zoho', 'Yahoo'].includes(provider)) notes.push('Ini menilai domain penyedia email, bukan akunmu. Keamanan akunmu ditentukan password dan verifikasi 2 langkah.');
  return { domain, provider, score: Math.round(score * 10) / 10, notes, advice };
}

async function analytics(email) {
  const r = await fetch('https://api.xposedornot.com/v1/breach-analytics?email=' + encodeURIComponent(email), { headers: { 'user-agent': 'crypto-consultant' } }).catch(() => null);
  if (!r) return { error: 'Layanan pengecekan tidak bisa dihubungi.' };
  if (r.status === 404) return { breaches: [] };
  if (r.status === 429) return { error: 'Layanan pengecekan sedang dibatasi. Coba lagi beberapa menit lagi.' };
  if (!r.ok) return { error: 'Layanan pengecekan menolak permintaan (' + r.status + ').' };
  const j = await r.json().catch(() => null);
  const det = j && j.ExposedBreaches && Array.isArray(j.ExposedBreaches.breaches_details) ? j.ExposedBreaches.breaches_details : [];
  return { breaches: det.map(b => ({ name: String(b.breach || b.breach_id || b.name || '?'), date: String(b.xposed_date || b.breached_date || ''), pw: String(b.password_risk || 'unknown').toLowerCase(), data: String(b.xposed_data || '').split(';').map(s => s.trim()).filter(Boolean), records: Number(b.xposed_records) || 0, domain: String(b.domain || ''), industry: String(b.industry || ''), details: String(b.details || '').substring(0, 400) })) };
}

const PWL = { plaintext: 'Password tersimpan terbuka (tanpa sandi)', easytocrack: 'Password disandikan lemah, mudah dipecahkan', hardtocrack: 'Password disandikan kuat, sulit dipecahkan', unknown: 'Cara penyimpanan password tidak diketahui' };

function judgeBreach(b, changed) {
  const hasPw = b.data.some(x => /passw/i.test(x));
  const ip = b.data.some(x => /ip address/i.test(x));
  const pers = b.data.filter(x => !/ip address|email|passw|username/i.test(x));
  const year = (b.date.match(/\d{4}/) || [''])[0];
  let lv = 1;
  let reuse = 'Hanya email yang bocor. Tidak bisa dipakai masuk akun. Risikonya spam dan phishing.';
  if (hasPw && changed === 'ya') {
    lv = pers.length ? 2 : 1;
    reuse = 'Password dari kebocoran ini sudah tidak berguna karena sudah kamu ganti.' + (pers.length ? ' Tapi ' + pers.slice(0, 4).join(', ') + ' tetap bisa dipakai untuk menyamar atau menipu.' : '');
  } else if (hasPw && (b.pw === 'plaintext' || b.pw === 'easytocrack')) {
    lv = 3;
    reuse = 'Masih bisa dipakai kalau password akun itu, atau akun lain dengan password yang sama, belum diganti' + (year ? ' sejak ' + year : '') + '.';
  } else if (hasPw && b.pw === 'hardtocrack') {
    lv = 1;
    reuse = 'Sulit dipakai. Hanya berbahaya kalau passwordmu pendek atau umum.';
  } else if (hasPw) {
    lv = 2;
    reuse = 'Cara penyimpanannya tidak diketahui. Anggap bisa dipakai sampai passwordnya diganti.';
  } else if (pers.length) {
    lv = 2;
    reuse = 'Tidak bisa dipakai masuk akun, tapi bisa dipakai untuk menyamar atau menipu karena ' + pers.slice(0, 4).join(', ') + ' ikut bocor.';
  }
  return { name: b.name, date: b.date, records: b.records, domain: b.domain || '', industry: b.industry || '', details: b.details || '', hasPw, pwLabel: hasPw ? (PWL[b.pw] || PWL.unknown) : 'Password tidak ikut bocor', ip, data: b.data, lv, reuse };
}

async function stealerLookup(kind, value) {
  const r = await fetch('https://cavalier.hudsonrock.com/api/json/v2/osint-tools/search-by-' + kind + '?' + kind + '=' + encodeURIComponent(value), { headers: { 'user-agent': 'crypto-consultant' }, signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!r) return { ok: false, stealers: [] };
  if (r.status === 404) return { ok: true, stealers: [] };
  if (!r.ok) return { ok: false, stealers: [] };
  const j = await r.json().catch(() => null);
  if (!j) return { ok: false, stealers: [] };
  const list = Array.isArray(j.stealers) ? j.stealers : [];
  return { ok: true, stealers: list.map(s => ({ date: String(s.date_compromised || '').substring(0, 10), family: String(s.stealer_family || ''), os: String(s.operating_system || ''), ip: String(s.ip || '') })) };
}

const RATE_FAST = 1e10;
const RATE_SLOW = 1e4;
const REF = [['password acak 8 huruf kecil', Math.pow(26, 8)], ['password acak 10 karakter campur huruf, angka, dan simbol', Math.pow(94, 10)]];

function humanTime(s) {
  if (s < 1) return 'kurang dari 1 detik';
  if (s < 60) return Math.round(s) + ' detik';
  if (s < 3600) return Math.round(s / 60) + ' menit';
  if (s < 86400) return Math.round(s / 3600) + ' jam';
  if (s < 31536000) return Math.round(s / 86400) + ' hari';
  const y = s / 31536000;
  return y < 1000 ? Math.round(y) + ' tahun' : 'lebih dari 1.000 tahun';
}

const crackLine = rate => REF.map(r => r[0] + ': sekitar ' + humanTime(r[1] / 2 / rate)).join('; ');

function dxBreach(b, c) {
  const hasPw = b.data.some(x => /passw/i.test(x));
  const ip = b.data.some(x => /ip address/i.test(x));
  const pers = b.data.filter(x => !/ip address|email|passw|username/i.test(x));
  const year = (b.date.match(/\d{4}/) || [''])[0];
  const weak = hasPw && b.pw !== 'hardtocrack';
  const pwTxt = PWL[b.pw] || PWL.unknown;
  const dalil = [];
  let level = 1;
  let label = 'SULIT DIPAKAI';
  if (hasPw) dalil.push('Password ikut bocor di ' + b.name + (year ? ' (' + year + ')' : '') + ': ' + pwTxt.toLowerCase() + '.');
  else dalil.push('Password tidak ikut bocor di ' + b.name + '. Yang bocor: ' + (b.data.join(', ') || '-') + '.');
  if (hasPw) {
    if (b.pw === 'plaintext') dalil.push('Karena tersimpan terbuka, penyerang tidak perlu menebak sama sekali.');
    else if (b.pw === 'easytocrack') dalil.push('Sandi cepat: penyerang bisa mencoba sekitar 10 miliar tebakan per detik (asumsi model zxcvbn). Rata-rata waktu jebol untuk ' + crackLine(RATE_FAST) + '. Password buatan manusia jauh lebih cepat jatuh daripada password acak.');
    else if (b.pw === 'hardtocrack') dalil.push('Sandi lambat: sekitar 10 ribu tebakan per detik (asumsi model zxcvbn). Rata-rata waktu jebol untuk ' + crackLine(RATE_SLOW) + '. Password buatan manusia jauh lebih cepat jatuh daripada password acak.');
    else dalil.push('Jenis sandi tidak diketahui. Jika sandinya cepat, rata-rata waktu jebol untuk ' + crackLine(RATE_FAST) + '. Jika lambat: ' + crackLine(RATE_SLOW) + '.');
  }
  if (weak) {
    let usable = true;
    if (c.changed === 'ya') { usable = false; dalil.push('Passwordnya sudah kamu ganti (menurut jawabanmu), jadi password yang bocor tidak berlaku lagi untuk akun itu.'); }
    else if (c.changed === 'belum') dalil.push('Passwordnya belum diganti sejak kebocoran, jadi password yang bocor masih berlaku.');
    else dalil.push('Belum diketahui apakah passwordnya sudah diganti. Selama belum, password yang bocor masih berlaku.');
    if (c.acct === 'hapus') { usable = false; dalil.push('Akunnya sudah dihapus, tidak ada akun yang bisa dimasuki.'); }
    else if (c.acct === 'tidak') dalil.push('Akun tidak dipakai lagi tapi belum dihapus. Akun terlantar tetap bisa dimasuki dan jarang dipantau pemiliknya.');
    else if (c.acct === 'aktif') dalil.push('Akun masih dipakai, jadi ada isi yang bisa diambil.');
    if (usable && c.tfa === 'ya') { dalil.push('Verifikasi 2 langkah aktif, jadi password saja tidak cukup untuk masuk.'); level = 2; label = 'PASSWORD TERBUKA, TAPI TERHALANG VERIFIKASI 2 LANGKAH'; }
    else if (usable) { level = 3; label = 'MASIH BISA DIPAKAI MASUK AKUN ITU'; if (c.tfa === 'tidak') dalil.push('Verifikasi 2 langkah mati, tidak ada penghalang kedua.'); }
    else { level = pers.length ? 2 : 1; label = pers.length ? 'TIDAK UNTUK MASUK AKUN, TAPI BISA DIPAKAI MENYAMAR' : 'SULIT DIPAKAI'; if (pers.length) dalil.push('Data pribadi (' + pers.slice(0, 5).join(', ') + ') tetap bocor dan dipakai penipu untuk menyamar. Mengganti password atau menghapus akun tidak menarik data itu kembali.'); }
    if (c.reuse === 'ya') { level = 3; label = 'BISA DIPAKAI MASUK AKUN LAIN YANG MEMAKAI PASSWORD SAMA'; dalil.push('Password yang sama dipakai di beberapa akun. Password lama yang bocor bisa dicoba ke akun lain, walau akun asalnya sudah diganti atau dihapus.'); }
  } else if (hasPw) {
    dalil.push('Password disimpan dengan sandi kuat, jadi menebaknya mahal bagi penyerang. Risiko ada hanya jika passwordmu pendek atau umum.');
    if (c.reuse === 'ya') { level = 2; label = 'PERLU DIWASPADAI KARENA PASSWORD SAMA DIPAKAI DI BANYAK AKUN'; dalil.push('Password sama dipakai di banyak akun, sehingga satu tebakan yang berhasil membuka semuanya.'); }
  } else if (pers.length) {
    level = 2;
    label = 'TIDAK UNTUK MASUK AKUN, TAPI BISA DIPAKAI MENYAMAR';
    dalil.push('Data pribadi (' + pers.slice(0, 5).join(', ') + ') dipakai penipu untuk menyamar sebagai kamu atau menembus verifikasi identitas.');
    if (c.acct === 'hapus') dalil.push('Menghapus akun tidak menarik kembali data yang sudah bocor.');
  } else {
    dalil.push('Hanya email yang bocor. Risikonya spam dan phishing.');
  }
  return { name: b.name, date: b.date, records: b.records, domain: b.domain || '', industry: b.industry || '', details: b.details || '', hasPw, pwLabel: hasPw ? pwTxt : 'Password tidak ikut bocor', ip, data: b.data, lv: level, label, dalil, reuse: label };
}

function dxStealer(s, c) {
  const dalil = ['Tercatat infeksi pencuri data pada ' + (s.date || 'tanggal tidak diketahui') + (s.family ? ' (' + s.family + (s.os ? ', ' + s.os : '') + ')' : '') + '.', 'Pencuri data mengambil password yang tersimpan di browser perangkat itu saat terinfeksi, apa pun kekuatan passwordnya.'];
  if (c.changed === 'ya') dalil.push('Kalau passwordnya diganti setelah tanggal itu dari perangkat yang sudah bersih, password baru aman. Kalau diganti dari perangkat yang sama, password baru ikut tercuri.');
  else dalil.push('Password yang tersimpan di perangkat itu dianggap sudah dipegang penyerang sampai diganti dari perangkat yang bersih.');
  return { name: 'Pencuri data (infostealer)', date: s.date, records: 0, domain: '', industry: '', details: '', hasPw: true, pwLabel: 'Password diambil langsung dari perangkat', ip: false, data: ['Passwords'], lv: 3, label: 'PERANGKAT PERNAH TERINFEKSI, PASSWORD TERSIMPAN TERCURI', dalil, reuse: 'PERANGKAT PERNAH TERINFEKSI' };
}

async function emailReport(email, ctx) {
  ctx = ctx || {};
  const sources = [];
  let list = [];
  const a = await analytics(email);
  sources.push({ name: 'XposedOrNot', ok: !a.error });
  if (!a.error) list = a.breaches;
  if (process.env.HIBP_KEY) {
    const b = await breachLookup(email);
    sources.push({ name: 'Have I Been Pwned', ok: !b.error });
    if (!b.error) b.breaches.forEach(x => {
      if (!list.some(y => y.name.toLowerCase() === String(x.name).toLowerCase())) list.push({ name: String(x.name), date: x.date || '', pw: 'unknown', data: x.data || [], records: 0, domain: '', industry: '', details: '' });
    });
  }
  const sl = await stealerLookup('email', email);
  sources.push({ name: 'Hudson Rock (pencuri data)', ok: sl.ok });
  if (!sources.some(s => s.ok)) return { error: 'Semua sumber pengecekan gagal. Coba lagi beberapa menit lagi.' };
  const items = list.map(b => dxBreach(b, ctx)).concat(sl.ok ? sl.stealers.slice(0, 3).map(s => dxStealer(s, ctx)) : []).sort((x, y) => y.lv - x.lv);
  const lead = items[0] || null;
  const okN = sources.filter(s => s.ok).length;
  const verdict = lead ? lead.label : 'Tidak ada kebocoran yang diketahui dari ' + okN + ' sumber yang menjawab. Ini bukan jaminan aman.';
  const verdictDalil = lead ? lead.dalil.slice(0, 4) : [];
  const advice = [];
  if (items.some(x => x.name.indexOf('Pencuri data') === 0)) advice.push('Bersihkan perangkat dulu (jalankan antivirus, hapus aplikasi yang tidak dikenal, reset pabrik bila ragu). Baru setelah itu ganti password dari perangkat yang bersih.');
  if (items.some(x => x.lv === 3)) advice.push('Ganti password akun yang terdampak, lalu ganti juga di akun lain yang memakai password yang sama. Satu akun satu password.');
  if (ctx.acct === 'tidak') advice.push('Hapus akun yang sudah tidak dipakai supaya tidak jadi pintu masuk.');
  if (ctx.tfa === 'tidak' || ctx.tfa === 'tahu') advice.push('Aktifkan verifikasi 2 langkah dengan aplikasi autentikator.');
  if (items.some(x => x.lv === 2 && !x.hasPw)) advice.push('Waspada telepon, SMS, atau pesan yang menyebut data pribadimu. Jangan pernah membagikan kode verifikasi.');
  const ipb = items.filter(x => x.ip).map(x => x.name);
  if (ipb.length) advice.push('Alamat IP ikut bocor di ' + ipb.join(', ') + '. IP rumah bisa berganti sehingga risikonya kecil. Restart modem atau pakai VPN bila khawatir.');
  let domain = null;
  try { domain = await domainRating(email.split('@')[1]); } catch (e) { domain = null; }
  if (domain) domain.advice.forEach(x => advice.push(x));
  if (!advice.length) advice.push('Tidak ada tindakan mendesak. Tetap pakai password unik dan verifikasi 2 langkah.');
  const lines = ['Email: ' + email, 'Sumber yang menjawab: ' + sources.filter(s => s.ok).map(s => s.name).join(', ') + (sources.some(s => !s.ok) ? ' (gagal: ' + sources.filter(s => !s.ok).map(s => s.name).join(', ') + ')' : ''), 'Status dari pengguna: password diganti=' + (ctx.changed || '-') + ', akun=' + (ctx.acct || '-') + ', verifikasi 2 langkah=' + (ctx.tfa || '-') + ', password sama di banyak akun=' + (ctx.reuse || '-'), 'Diagnosis: ' + verdict];
  items.forEach(x => lines.push('- ' + x.name + (x.date ? ' (' + x.date + ')' : '') + ' => ' + x.label + '. Dalil: ' + x.dalil.join(' ')));
  if (domain) lines.push('Rating keamanan email domain ' + domain.domain + ': ' + domain.score + '/10. ' + domain.notes.join(' '));
  lines.push('Saran: ' + advice.join(' | '));
  return { email, count: items.length, verdict, verdictLv: lead ? lead.lv : 0, verdictDalil, sources, items, advice, notes: [], domain, text: lines.join('\n') };
}

const PLAT = [['instagram.com', 'Instagram'], ['facebook.com', 'Facebook'], ['fb.com', 'Facebook'], ['tiktok.com', 'TikTok'], ['twitter.com', 'X'], ['x.com', 'X']];

const decode = s => String(s || '').replace(/&amp;/g, '&').replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#x([0-9a-f]+);/gi, (m, h) => String.fromCodePoint(parseInt(h, 16))).replace(/&#(\d+);/g, (m, d) => String.fromCodePoint(parseInt(d, 10)));

function metaOf(html, prop) {
  const tags = html.match(/<meta[^>]*>/gi) || [];
  for (const t of tags) {
    const low = t.toLowerCase();
    if (low.includes('"' + prop + '"') || low.includes("'" + prop + "'")) {
      const m = /content=(["'])([\s\S]*?)\1/i.exec(t);
      if (m) return m[2];
    }
  }
  return '';
}

async function readProfile(raw) {
  let u;
  try { u = new URL(/^https?:\/\//i.test(raw) ? raw : 'https://' + raw); } catch (e) { return { link: raw, error: 'Tautan tidak valid.' }; }
  if (blockedHost(u.hostname)) return { link: raw, error: 'Alamat itu tidak boleh dibaca.' };
  const host = u.hostname.replace(/^(www|m|mobile)\./, '');
  const pl = PLAT.find(p => host === p[0] || host.endsWith('.' + p[0]));
  if (!pl) return { link: raw, error: 'Platform tidak dikenali. Pakai tautan Instagram, Facebook, TikTok, atau X.' };
  const seg = u.pathname.split('/').filter(Boolean);
  let user = (seg[0] || '').replace(/^@/, '');
  if (pl[1] === 'Facebook' && seg[0] === 'profile.php') user = u.searchParams.get('id') || '';
  if (!user) return { link: raw, platform: pl[1], error: 'Nama pengguna tidak ada di tautan.' };
  const r = await fetch(u.href, { redirect: 'follow', signal: AbortSignal.timeout(8000), headers: { 'user-agent': 'Mozilla/5.0 (compatible; crypto-consultant)', 'accept-language': 'id,en;q=0.8' } }).catch(() => null);
  if (!r) return { link: raw, platform: pl[1], user, error: 'Halaman tidak bisa dijangkau.' };
  const html = (await r.text().catch(() => '')).substring(0, 200000);
  const title = decode(metaOf(html, 'og:title') || (/<title>([\s\S]*?)<\/title>/i.exec(html) || [])[1] || '');
  const desc = decode(metaOf(html, 'og:description') || metaOf(html, 'description'));
  let bio = '';
  let priv = null;
  let bioLink = '';
  if (pl[1] === 'TikTok') {
    const sg = /"signature":"((?:[^"\\]|\\.)*)"/.exec(html);
    if (sg) { try { bio = JSON.parse('"' + sg[1] + '"'); } catch (e) { bio = sg[1]; } }
    const pv = /"privateAccount":(true|false)/.exec(html);
    if (pv) priv = pv[1] === 'true';
    const bl = /"bioLink":\{"link":"([^"]+)"/.exec(html);
    if (bl) bioLink = bl[1];
  }
  const walled = !desc || /log\s?in|masuk/i.test(desc);
  const readable = !!bio.trim() || priv !== null || !walled;
  if (!readable) return { link: raw, platform: pl[1], user, readable: false };
  const shown = (bio || desc || title).trim();
  const pool = shown + ' ' + title + ' ' + bioLink;
  const emails = Array.from(new Set(pool.match(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g) || []));
  const phones = Array.from(new Set(pool.match(/(?:\+62|62|0)8\d[\d\s().-]{6,12}\d/g) || [])).map(x => x.trim());
  const urls = Array.from(new Set((pool.match(/https?:\/\/[^\s"<>]+/g) || []).concat(bioLink ? [bioLink] : [])));
  const own = pl[0];
  const otherLinks = urls.filter(x => { try { return !new URL(x).hostname.includes(own); } catch (e) { return false; } });
  return { link: raw, platform: pl[1], user, readable: true, bio: shown.substring(0, 300), emails, phones, otherLinks, priv };
}

const GUIDE = {
  Instagram: ['https://accountscenter.instagram.com/', 'Pusat Akun, bagian Kata sandi dan keamanan'],
  Facebook: ['https://www.facebook.com/settings', 'Pengaturan, bagian Kata sandi dan keamanan'],
  TikTok: ['https://www.tiktok.com/setting', 'Pengaturan dan privasi, bagian Keamanan dan izin'],
  X: ['https://x.com/settings/account', 'Pengaturan, bagian Keamanan dan akses akun']
};

async function profileReport(links) {
  const profiles = [];
  for (const l of links) profiles.push(await readProfile(l));
  const F = [];
  const add = (lv, t) => F.push({ lv, t });
  for (const p of profiles) {
    const nm = (p.platform || 'Tautan') + (p.user ? ' (' + p.user + ')' : '');
    if (p.error) { add(0, nm + ': ' + p.error); continue; }
    if (!p.readable) add(0, nm + ': profil ini tidak tampil tanpa login, jadi penilaiannya memakai langkah di bawah.');
    else {
      if (p.emails.length || p.phones.length) add(2, nm + ': ' + [].concat(p.emails, p.phones).join(', ') + ' terlihat di profil publik. Penjahat bisa memakainya untuk phishing atau menebak pemulihan akun.');
      if (p.otherLinks.length) add(1, nm + ': profil menautkan akun atau situs lain: ' + p.otherLinks.slice(0, 4).join(', ') + '.');
      if (p.priv === true) add(0, nm + ': akun diatur pribadi.');
      if (p.priv === false) add(1, nm + ': akun publik, siapa pun bisa melihat isinya.');
    }
    if (p.user && /^[A-Za-z0-9._-]{3,}$/.test(p.user) && !/^\d+$/.test(p.user)) {
      const st = await stealerLookup('username', p.user);
      if (!st.ok) add(0, nm + ': pengecekan log pencuri data sedang dibatasi, ulangi beberapa menit lagi.');
      else if (st.stealers.length) add(3, nm + ': nama pengguna ini muncul di log pencuri data (' + st.stealers.slice(0, 2).map(s => (s.date || 'tanggal tidak diketahui') + (s.family ? ', ' + s.family : '')).join('; ') + '). Cocok berdasarkan nama pengguna saja, bisa juga orang lain yang memakai nama yang sama. Kalau akun ini milikmu, bersihkan perangkat lalu ganti password dari perangkat yang bersih.');
      else add(0, nm + ': nama pengguna tidak ditemukan di log pencuri data.');
    }
    const g = GUIDE[p.platform];
    if (g) add(2, nm + ': anggap akun ini belum terlindungi sampai langkah ini selesai. Buka ' + g[0] + ' (biasanya di ' + g[1] + '). 1) Aktifkan verifikasi 2 langkah dengan aplikasi autentikator. 2) Lihat daftar tempat login dan keluarkan yang tidak dikenal. 3) Pastikan email dan nomor pemulihan milikmu sendiri dan bukan milik orang lain. 4) Lepas aplikasi pihak ketiga yang tidak kamu kenal.');
  }
  const users = profiles.filter(p => p.user && !p.error).map(p => p.user.toLowerCase());
  const dup = users.filter((u, i) => users.indexOf(u) !== i);
  if (dup.length) add(1, 'Nama pengguna yang sama (' + dup[0] + ') dipakai di lebih dari satu platform. Akun-akun itu mudah dilacak satu sama lain.');
  const lines = ['Hasil membaca profil publik:'];
  profiles.forEach(p => lines.push('- ' + (p.platform || 'Tautan') + (p.user ? ' (' + p.user + ')' : '') + ': ' + (p.error || (p.readable ? 'terbaca. ' + (p.bio ? 'Isi: ' + p.bio : 'Tidak ada teks bio.') : 'tidak tampil tanpa login'))));
  lines.push('Temuan:\n' + listF(F.filter(f => f.lv > 0)));
  F.filter(f => f.lv === 0).forEach(f => lines.push('Info: ' + f.t));
  return { profiles: profiles.map(p => ({ platform: p.platform || '', user: p.user || '', readable: !!p.readable, error: p.error || '', bio: p.bio || '' })), findings: sortF(F), text: lines.join('\n') };
}

async function phoneReport(raw, changed) {
  const key = process.env.HIBP_KEY;
  if (!key) return { error: 'Cek nomor telepon belum tersedia.' };
  let d = raw.replace(/[^\d+]/g, '');
  if (d.startsWith('00')) d = '+' + d.substring(2);
  else if (d.startsWith('0')) d = '+62' + d.substring(1);
  if (!d.startsWith('+')) d = '+' + d;
  const call = acct => fetch('https://haveibeenpwned.com/api/v3/breachedaccount/' + encodeURIComponent(acct) + '?truncateResponse=false', { headers: { 'hibp-api-key': key, 'user-agent': 'crypto-consultant' } }).catch(() => null);
  let r = await call(d);
  if (r && r.status === 400) r = await call(d.substring(1));
  if (!r) return { error: 'Layanan pengecekan tidak bisa dihubungi.' };
  let list = [];
  if (r.status !== 404) {
    if (!r.ok) return { error: 'Layanan pengecekan menolak permintaan (' + r.status + ').' };
    list = await r.json();
  }
  const items = list.map(b => judgeBreach({ name: b.Name, date: b.BreachDate || '', pw: 'unknown', data: b.DataClasses || [], records: b.PwnCount || 0 }, changed)).sort((x, y) => y.lv - x.lv);
  const top = items.reduce((m, x) => Math.max(m, x.lv), 0);
  const verdict = !items.length ? 'Tidak ada kebocoran yang diketahui untuk nomor ini. Ini bukan jaminan aman.' : top >= 2 ? 'SEBAGIAN. Nomor dan data pribadi yang bocor bisa dipakai untuk menyamar atau menipu.' : 'KECIL. Data yang bocor sulit dipakai.';
  const advice = items.length
    ? ['Waspada telepon, SMS, dan pesan yang menyebut data pribadimu. Jangan pernah membagikan kode verifikasi.', 'Pakai verifikasi 2 langkah lewat aplikasi autentikator, bukan SMS, di akun penting.', 'Hubungi operator untuk mengunci nomor dari pengalihan SIM.']
    : ['Tidak ada tindakan mendesak. Tetap waspada pada pesan yang meminta kode verifikasi.'];
  const lines = ['Nomor: ' + d, 'Jumlah kebocoran: ' + items.length, 'Bisa dipakai lagi: ' + verdict];
  items.forEach(x => lines.push('- ' + x.name + (x.date ? ' (' + x.date + ')' : '') + ': data: ' + (x.data.join(', ') || '-') + '; ' + x.reuse));
  lines.push('Saran: ' + advice.join(' | '));
  return { email: d, count: items.length, verdict, verdictLv: top, items, advice, notes: [], domain: null, text: lines.join('\n') };
}

async function openGosipOrder(me) {
  const ids = await jget('konsul:orders:' + me, []);

  for (const id of ids.slice().reverse()) {
    const o = await jget('konsul:order:' + id, null);
    const service = o && SERVICES[o.service];

    if (o && ['menunggu', 'lunas'].includes(o.status) &&
        service && service.includes.includes('gosip') && !o.groupId) {
      return o;
    }
  }
  return null;
}

async function groupPayment(g) {
  if (!g.orderId) return { paid: true, order: null };

  const order = await jget('konsul:order:' + g.orderId, null);
  return {
    paid: !!(order && order.status === 'lunas'),
    order
  };
}


const BEN = {
  aktivitas: 'Alat Aktivitas Baru aktif 24 jam dari sekarang. Buka tab Pesanan lalu isi email, tautan profil, dan keluh kesahmu.',
  gosip: 'Grup Gosipmu sudah aktif. Buka tab Grup.',
  cryptanalysis: 'Kirim tautan situs, aplikasi, atau repositori GitHub yang ingin dianalisa lewat DM ini. Hasilnya muncul di tab Pesanan.'
};

const okSec = (a, b) => {
  const x = Buffer.from(String(a));
  const y = Buffer.from(String(b));
  return x.length === y.length && timingSafeEqual(x, y);
};

async function grant(o) {
  if (o.granted) return;
  o.granted = true;
  await jset('konsul:order:' + o.id, o);
  const ow = ownerAddr();
  if (!ADDR.test(ow)) return;
  const s = SERVICES[o.service];
  if (!s) return;
  const price = String(o.price).replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  const text = 'Pembayaran ' + s.name + ' diterima (Rp' + price + '). Manfaatmu:\n' + s.includes.map(x => '- ' + BEN[x]).join('\n');
  const key = pairKey(o.addr, ow);
  const t = await jget(key, []);
  t.push({ from: ow, text, ts: Date.now() });
  await jset(key, t.slice(-200));
  await redis.sadd('dminbox:' + o.addr, ow);
  await redis.sadd('dminbox:' + ow, o.addr);
}

async function checkOrder(o, cache) {
  if (o.status !== 'menunggu' || o.method !== 'btc') return o;
  cache = cache || {};
  if (!cache[o.btc]) {
    const r = await fetch('https://blockstream.info/api/address/' + o.btc + '/txs').catch(() => null);
    cache[o.btc] = r && r.ok ? await r.json().catch(() => []) : [];
  }
  for (const tx of cache[o.btc]) {
    const conf = !!(tx.status && tx.status.confirmed);
    if (conf && tx.status.block_time * 1000 < o.ts - 600000) continue;
    if (await redis.get('konsul:tx:' + tx.txid)) continue;
    let got = 0;
    for (const v of tx.vout) if (v.scriptpubkey_address === o.btc) got += v.value;
    if (got !== o.sat) continue;
    if (conf) {
      o.status = 'lunas';
      o.paidAt = Date.now();
      o.txid = tx.txid;
      await redis.set('konsul:tx:' + tx.txid, o.id);
      await jset('konsul:order:' + o.id, o);
      await grant(o);
    } else if (!o.seen) {
      o.seen = true;
      await jset('konsul:order:' + o.id, o);
    }
    break;
  }
  return o;
}


async function groupActive(g) {
  if (g.free || g.paidBy || g.owner === ownerAddr()) return true;
  const ids = await jget('konsul:orders:' + g.owner, []);
  for (const id of ids) {
    const o = await jget('konsul:order:' + id, null);
    const s = o && SERVICES[o.service];
    if (o && o.status === 'lunas' && s && s.includes.includes('gosip') && !o.groupId) {
      o.groupId = g.id;
      await jset('konsul:order:' + o.id, o);
      g.paidBy = o.id;
      await jset('grp:' + g.id, g);
      return true;
    }
  }
  return false;
}

async function inner(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });
  const body = req.body || {};
  const act = body.action;
  const me = (await getSession(req)) || '';
  const owner = !!me && me === ownerAddr();
  const fail = (c, m) => res.status(c).json({ success: false, error: m });
  const ok = o => res.status(200).json(Object.assign({ success: true }, o));

  if (act === 'status') {
    return ok({ services: publicServices(), btc: !!process.env.BTC_MAIN, hibp: !!process.env.HIBP_KEY, owner: ownerAddr(), me: me ? { address: me, owner } : null });
  }


  if (act === 'order_create') {
    const s = SERVICES[body.service];
    if (!s) return fail(400, 'Layanan tidak dikenal.');
    const mine = await jget('konsul:orders:' + me, []);
    for (const id of mine) {
      const x = await jget('konsul:order:' + id, null);
      if (x && x.service === body.service && x.status === 'menunggu') return ok({ order: shape(x, false) });
    }
    const btc = process.env.BTC_MAIN || '';
    const rt = await rate();
    if (!btc || !rt) return fail(500, 'Pembayaran Bitcoin belum siap.');
    const open = await jget('konsul:open', []);
    const used = new Set();
    const live = [];
    for (const id of open) {
      const x = await jget('konsul:order:' + id, null);
      if (x && x.status === 'menunggu' && Date.now() - x.ts < 3 * DAY) { used.add(x.sat); live.push(id); }
    }
    let sat = Math.ceil(s.price / rt * 1e8) + 1 + Math.floor(Math.random() * 999);
    while (used.has(sat)) sat++;
    const o = { id: genId(8), addr: me, service: body.service, name: s.name, price: s.price, status: 'menunggu', ts: Date.now(), sat, btc, rate: rt };
    live.push(o.id);
    await jset('konsul:open', live);
    await jset('konsul:order:' + o.id, o);
    mine.push(o.id);
    await jset('konsul:orders:' + me, mine);
    const all = await jget('konsul:all', []);
    all.push(o.id);
    await jset('konsul:all', all.slice(-300));
    return ok({ order: shape(o, false) });
  }

  if (act === 'order_check') {
    const o = await jget('konsul:order:' + String(body.id || ''), null);
    if (!o || o.addr !== me) return fail(404, 'Pesanan tidak ditemukan.');
    await checkOrder(o);
    return ok({ order: shape(o, false) });
  }

  if (act === 'orders') {
    const ids = await jget('konsul:orders:' + me, []);
    const out = [];
    const cache = {};
    let nw = 0;
    for (const id of ids.slice(-30).reverse()) {
      const o = await jget('konsul:order:' + id, null);
      if (!o) continue;
      if (o.status === 'menunggu' && nw < 3) { nw++; await checkOrder(o, cache); }
      out.push(shape(o, false));
    }
    const unlocked = owner || (await entitled(me, 'aktivitas'));
    return ok({ orders: out, aktivitas: unlocked });
  }

  if (act === 'dm_send') {
    const to = ADDR.test(String(body.to || '')) ? body.to : ownerAddr();
    if (!ADDR.test(to)) return fail(400, 'Alamat tujuan belum diatur.');
    const text = String(body.text || '').trim().substring(0, 1000);
    if (!text) return fail(400, 'Pesan kosong.');
    if (!(await redis.get('acct:' + to))) return fail(404, 'Alamat tujuan tidak dikenal.');
    const rk = 'dmrl:' + me + ':' + new Date().toISOString().substring(0, 10);
    const n = await redis.incr(rk);
    if (n === 1) await redis.expire(rk, 90000);
    if (n > 30) return fail(429, 'Batas pesan harian tercapai.');
    const k = pairKey(me, to);
    const t = await jget(k, []);
    t.push({ from: me, text, ts: Date.now() });
    await jset(k, t.slice(-200));
    await redis.sadd('dminbox:' + to, me);
    await redis.sadd('dminbox:' + me, to);
    return ok({});
  }

  if (act === 'dm_thread') {
    const peer = ADDR.test(String(body.peer || '')) ? body.peer : ownerAddr();
    if (!ADDR.test(peer)) return ok({ messages: [], peer: '' });
    return ok({ messages: await jget(pairKey(me, peer), []), peer });
  }

  if (act === 'breach_email') {
    if (!owner && !(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const email = String(body.email || '').trim().toLowerCase();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail(400, 'Email tidak valid.');
    const lk = await breachLookup(email);
    if (lk.error) return fail(502, lk.error);
    return ok({ breaches: lk.breaches });
  }

  if (act === 'email_report') {
    if (!owner && !(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const raw = String(body.email || '').trim();
    const changed = String(body.changed || '');
    if (!raw.includes('@') && /^\+?[0-9][0-9\s().-]{6,18}$/.test(raw)) {
      const rp = await phoneReport(raw, changed);
      if (rp.error) return fail(502, rp.error);
      return ok(rp);
    }
    const email = raw.toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail(400, 'Isi email atau nomor telepon yang valid.');
    const rep = await emailReport(email, { changed, acct: String(body.acct || ''), tfa: String(body.tfa || ''), reuse: String(body.reuse || '') });
    if (rep.error) return fail(502, rep.error);
    return ok(rep);
  }

  if (act === 'profile_report') {
    if (!owner && !(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const links = String(body.links || '').split(/[\s,;]+/).filter(Boolean).slice(0, 4);
    if (!links.length) return fail(400, 'Tempel minimal satu tautan profil.');
    return ok(await profileReport(links));
  }

  if (act === 'group_create') {
    const max = Math.min(500, Math.max(0, parseInt(body.max, 10) || 0));
    const mine = await jget('grp:mine:' + me, []);
    if (mine.length >= 30) return fail(429, 'Batas jumlah grup tercapai.');
    const g = { id: genId(12), owner: me, max, delay: 5, ts: Date.now(), members: [me], free: owner, paidBy: '' };
    await jset('grp:' + g.id, g);
    mine.push(g.id);
    await jset('grp:mine:' + me, mine);
    return ok({ id: g.id, max, delay: g.delay, active: await groupActive(g) });
  }

  if (act === 'group_mine') {
    const ids = await jget('grp:mine:' + me, []);
    const out = [];
    for (const id of ids.slice(-20).reverse()) {
      const g = await jget('grp:' + id, null);
      if (g) out.push({ id: g.id, max: g.max, delay: g.delay, count: g.members.length, mine: g.owner === me, active: await groupActive(g) });
    }
    return ok({ groups: out });
  }

  if (['group_info', 'group_join', 'group_send', 'group_msgs', 'group_set'].includes(act)) {
    const g = await jget('grp:' + String(body.id || ''), null);
    if (!g) return fail(404, 'Grup tidak ditemukan.');
    const isMember = g.members.includes(me);
    if (act === 'group_info') return ok({ id: g.id, max: g.max, delay: g.delay, count: g.members.length, member: isMember, mine: g.owner === me, active: await groupActive(g) });
    if (act === 'group_join') {
      if (!isMember) {
        if (g.max > 0 && g.members.length >= g.max) return fail(409, 'Grup sudah penuh.');
        g.members.push(me);
        await jset('grp:' + g.id, g);
        const mine = await jget('grp:mine:' + me, []);
        if (!mine.includes(g.id)) { mine.push(g.id); await jset('grp:mine:' + me, mine); }
      }
      return ok({ id: g.id, delay: g.delay, count: g.members.length, mine: g.owner === me, active: await groupActive(g) });
    }
    if (!isMember) return fail(403, 'Gabung grup dulu.');
    if (act === 'group_set') {
      if (g.owner !== me) return fail(403, 'Hanya pembuat grup.');
      if (body.max !== undefined) g.max = Math.min(500, Math.max(0, parseInt(body.max, 10) || 0));
      g.delay = Math.min(30, Math.max(5, parseInt(body.delay, 10) || g.delay));
      await jset('grp:' + g.id, g);
      return ok({ max: g.max, delay: g.delay });
    }
    const active = await groupActive(g);
    if (act === 'group_send') {
      if (!active) return fail(402, 'Grup belum aktif. Pembuat grup belum membayar.');
      const text = String(body.text || '').trim().substring(0, 500);
      if (!text) return fail(400, 'Pesan kosong.');
      const got = await redis.set('gd:' + g.id + ':' + me, '1', { ex: g.delay, nx: true });
      if (!got) {
        const w = await redis.ttl('gd:' + g.id + ':' + me);
        return fail(429, 'Tunggu ' + (w > 0 ? w : g.delay) + ' detik lagi.');
      }
      const m = await jget('grp:msgs:' + g.id, []);
      m.push({ n: me.substring(0, 6), me, text, ts: Date.now() });
      await jset('grp:msgs:' + g.id, m.slice(-300));
      return ok({});
    }
    const after = Number(body.after) || 0;
    const m = await jget('grp:msgs:' + g.id, []);
    return ok({ active, delay: g.delay, messages: m.filter(x => x.ts > after).map(x => ({ n: x.n, mine: x.me === me, text: x.text, ts: x.ts })) });
  }

  if (act === 'generator_src') {
    if (!owner && !(await entitled(me, 'aktivitas'))) return res.status(402).json({ success: false, need: 'bayar', error: 'Generator terbuka setelah pembayaran Rp40.000.' });
    return ok({ src: SAMAR_SRC });
  }

  if (act === 'client_ai') {
    if (!owner && !(await entitled(me, 'aktivitas'))) return fail(403, 'Layanan Aktivitas Baru belum aktif.');
    const rk = 'cairl:' + me + ':' + new Date().toISOString().substring(0, 10);
    const n = await redis.incr(rk);
    if (n === 1) await redis.expire(rk, 90000);
    if (!owner && n > 15) return fail(429, 'Batas analisa harian tercapai.');
    const text = String(body.text || '').substring(0, 12000);
    if (!text.trim()) return fail(400, 'Isi data yang ingin dianalisa.');
    const out = await groq(PROMPTS.client, [{ role: 'user', content: text }]);
    if (out.error) return fail(502, out.error);
    return ok({ text: out.text });
  }

  if (!owner) return fail(403, 'Hanya owner.');

  if (act === 'owner_orders') {
    const all = await jget('konsul:all', []);
    const out = [];
    const cache = {};
    let nw = 0;
    for (const id of all.slice(-60).reverse()) {
      const o = await jget('konsul:order:' + id, null);
      if (!o) continue;
      if (o.status === 'menunggu' && nw < 10) { nw++; await checkOrder(o, cache); }
      out.push(shape(o, true));
    }
    return ok({ orders: out });
  }

  if (act === 'owner_mark_paid') {
    const o = await jget('konsul:order:' + String(body.id || ''), null);
    if (!o) return fail(404, 'Pesanan tidak ditemukan.');
    if (o.status !== 'lunas') {
      o.status = 'lunas';
      o.paidAt = Date.now();
      o.manual = true;
      await jset('konsul:order:' + o.id, o);
      await grant(o);
    }
    return ok({ order: shape(o, true) });
  }

  if (act === 'owner_deliver') {
    const o = await jget('konsul:order:' + String(body.id || ''), null);
    if (!o) return fail(404, 'Pesanan tidak ditemukan.');
    o.result = String(body.result || '').substring(0, 6000);
    await jset('konsul:order:' + o.id, o);
    return ok({});
  }

  if (act === 'dm_inbox') {
    const peers = await redis.smembers('dminbox:' + me);
    const out = [];
    for (const p of peers) {
      const t = await jget(pairKey(me, p), []);
      const last = t.length ? t[t.length - 1] : null;
      out.push({ peer: p, last: last ? last.text.substring(0, 80) : '', ts: last ? last.ts : 0 });
    }
    out.sort((a, b) => b.ts - a.ts);
    return ok({ peers: out });
  }

  if (act === 'owner_ai') {
    const tool = ['aktivitas', 'gosip', 'ringkas'].includes(body.tool) ? body.tool : 'cryptanalysis';
    const text = String(body.text || '').substring(0, 20000);
    const f = body.fields && typeof body.fields === 'object' ? body.fields : {};
    let ctx = '';
    if (tool === 'aktivitas') {
      const em = String(f.email || '').trim().toLowerCase();
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(em)) {
        const lk = await breachLookup(em);
        let line = 'tidak ditemukan di data kebocoran yang diketahui';
        if (lk.error) line = 'pengecekan gagal (' + lk.error + ')';
        else if (lk.breaches.length) line = lk.breaches.length + ' kebocoran: ' + lk.breaches.map(b => b.name + (b.date ? ' (' + b.date + ')' : '')).join('; ');
        ctx += 'Hasil cek kebocoran untuk ' + em + ': ' + line + '\n\n';
      }
    }
    if (tool === 'ringkas') {
      if (!ADDR.test(String(body.peer || ''))) return fail(400, 'Buka percakapan klien dulu.');
    } else if (!text.trim() && !ctx && !String(f.url || body.url || '').trim()) {
      return fail(400, 'Isi pesan.');
    }
    let scanText = '';
    if (tool === 'cryptanalysis') {
      const field = String(f.url || body.url || '').trim();
      const raw = (field + (text.length < 300 ? ' ' + text : '')).trim();
      const found = raw.match(/https?:\/\/[^\s<>"']+|[^\s<>"'@\/]+@[^\s<>"'@]+\.[a-z]{2,}|\b(?:www\.)?(?:instagram|facebook|tiktok|x|twitter|github)\.com\/[^\s<>"']+/gi) || [];
      if (field && !found.length) found.push(field);
      const lines = [];
      for (const it of Array.from(new Set(found)).slice(0, 3)) {
        if (it.indexOf('@') > 0 && !/^https?:/i.test(it)) {
          const dom = it.split('@')[1].toLowerCase();
          const d = await domainRating(dom).catch(() => null);
          const line = d ? 'Kriptografi dan keamanan email domain ' + d.domain + ': ' + d.score + '/10. ' + d.notes.join(' ') : 'Domain email ' + dom + ' tidak bisa diperiksa.';
          ctx += line + '\n\n';
          lines.push(line);
          continue;
        }
        const u = /^https?:/i.test(it) ? it : 'https://' + it;
        const sc = await scanTarget(u);
        if (sc.error) { ctx += it + ': ' + sc.error + '\n\n'; lines.push(it + ': ' + sc.error); continue; }
        let host = '';
        try { host = new URL(u).hostname; } catch (e) { host = ''; }
        const social = PLAT.some(p => host === p[0] || host.endsWith('.' + p[0]));
        const head = social ? 'Tautan profil sosmed. Yang terukur adalah kriptografi sambungan platform (berlaku untuk semua akunnya), bukan isi akun.\n' : '';
        ctx += head + sc.text + '\n\n';
        lines.push(head + sc.summary);
      }
      scanText = lines.join('\n\n');
    }
    if ((body.withThread || tool === 'ringkas') && ADDR.test(String(body.peer || ''))) {
      const t = await jget(pairKey(me, body.peer), []);
      if (tool === 'ringkas' && !t.length) return fail(400, 'Percakapan masih kosong.');
      ctx += 'Percakapan dengan klien:\n' + t.slice(-20).map(m => (m.from === me ? 'Saya: ' : 'Klien: ') + m.text).join('\n') + '\n\n';
    }
    const hist = tool === 'ringkas' ? [] : cleanHist(body.history);
    const last = text.trim() || (tool === 'ringkas' ? 'Rangkum percakapan di atas.' : 'Analisa data di atas.');
    const out = await groq(PROMPTS[tool], hist.concat([{ role: 'user', content: ctx + last }]));
    if (out.error) return fail(502, out.error);
    return ok({ text: out.text, scanText });
  }

  return fail(400, 'Aksi tidak dikenal.');
}

async function handler(req, res) {
  try {
    return await inner(req, res);
  } catch (e) {
    return res.status(500).json({ success: false, error: 'Kesalahan server: ' + String((e && e.message) || e).substring(0, 200) });
  }
}

const guarded = withAuth(handler, ['status']);

export default async function entry(req, res) {
  return guarded(req, res);
}

export const config = { maxDuration: 30 };
