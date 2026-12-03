const crypto = require('crypto');
const BASE = 'https://www.ditznesia.com/api/dev/';
const KEY = () => 'ae4674b4b4b9d22a91d8c2615a976ceb';
const MARKUP = () => Number(process.env.DITZ_MARKUP || 0);
const RURL = () => 'https://striking-macaque-209704.upstash.io';
const RTOK = () => 'gQAAAAAAAzMoAAIgcDIzOWE4YzMwMzhmMWQ0MDczOTJmZjdkYWJhMGZkMjFhNA';
/* ---- Konfigurasi log channel Telegram (isi langsung di sini, tanpa .env). Dikosongkan = log dimatikan ---- */
const TG_TOKEN = () => '9228073027:AAHoSvSdFnvTN85YkJl1Y5aFeqECkW6bWhc';   // token bot dari @BotFather, contoh '123456:ABC-DEF...'
const TG_LOG = () => '@Informationordernokos';     // id channel '-100xxxxxxxxxx' atau '@namachannel' (bot harus admin channel)
const WEB_URL = () => 'https://store-digitecid.vercel.app';    // alamat webmu, contoh 'https://namaweb.vercel.app'
/* ---- Stok Admin: Gmail penerima kode WhatsApp (dibaca lewat IMAP, pakai App Password Gmail). Bisa ditimpa lewat env SMTP_USER / SMTP_PASS ---- */
const SA_USER = () => process.env.SMTP_USER || 'rumahotpxcode@gmail.com';
const SA_PASS = () => process.env.SMTP_PASS || 'jofg rfth qgdu hnga';
const SA_WAIT = 10 * 60 * 1000;   // batas tunggu kode (ms). Lewat ini: nomor kembali ke stok dan saldo dikembalikan
const READ = new Set(['countries', 'services', 'operators', 'otpwa-services', 'shopee-countries', 'tg-countries']);
const REFUND = new Set(['canceled', 'cancelled', 'expired', 'failed', 'refunded', 'timeout', 'batal', 'kadaluarsa']);
const kEmail = (e) => String(e || '').toLowerCase().replace(/[^a-z0-9]/g, '_');
const mask = (u) => { const s = String(u || ''); return s.slice(0, 2) + '***' + s.slice(-1); };
const sell = (p) => Math.round(Number(p || 0) * (1 + MARKUP() / 100));

class HttpErr extends Error { constructor(code, detail) { super(detail); this.code = code; } }

async function R(...cmd) {
  if (!RURL() || !RTOK()) throw new HttpErr(500, 'Database saldo belum diisi (UPSTASH_URL / UPSTASH_TOKEN)');
  const r = await fetch(RURL(), { method: 'POST', headers: { Authorization: 'Bearer ' + RTOK() }, body: JSON.stringify(cmd) });
  const j = await r.json();
  if (j.error) throw new HttpErr(500, 'Database error');
  return j.result;
}

async function ditz(path, params) {
  const p = new URLSearchParams(params || {});
  p.set('apikey', KEY());
  const r = await fetch(BASE + path + '?' + p.toString());
  const t = await r.text();
  let d; try { d = JSON.parse(t); } catch (e) { d = { detail: 'Respons API tidak valid' }; }
  if (!r.ok || (d && !Array.isArray(d) && d.detail)) throw new HttpErr(r.ok ? 400 : r.status, (d && d.detail) || ('HTTP ' + r.status));
  return d;
}

const feedPush = async (k, u, x, m) => { try { await R('LPUSH', 'feed', JSON.stringify({ id: Date.now().toString(36) + Math.random().toString(36).slice(2, 5), k, u: mask(u), x, t: Date.now() })); await R('LTRIM', 'feed', 0, 49); } catch (e) { /* feed tidak boleh menggagalkan order */ } await tgNotify(k, u, x, m); };
const bal = async (u) => Number(await R('GET', 'bal:' + u)) || 0;
const credit = (u, n) => R('INCRBY', 'bal:' + u, Math.round(n));

/* ---- Log ke channel Telegram: user baru, order menunggu OTP, order berhasil, deposit dibuat, deposit berhasil ----
   Token, id channel, dan alamat web diisi di bagian konfigurasi paling atas file ini.
   Bot harus jadi admin channel. Kode OTP TIDAK dikirim ke channel. Kalau kosong, log dilewati. */
const hesc = (s) => String(s == null ? '' : s).replace(/[&<>]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;' }[c]));
const rp = (n) => 'Rp ' + Number(n || 0).toLocaleString('id-ID');
const maskNum = (n) => { const s = String(n || '').replace(/\D/g, ''); return s.length > 8 ? s.slice(0, 5) + '••••' + s.slice(-3) : s; };
// st = warna tombol Telegram: success (hijau), primary (biru), danger (merah)
const TG_TPL = {
  join:      { head: '👤 USER BARU DI WEB',   st: 'success', info: '🎉 Akun baru saja terdaftar' },
  order:     { head: '⏳ ORDER MENUNGGU OTP', st: 'primary', info: '⏳ Menunggu OTP masuk' },
  otp:       { head: '✅ ORDER BERHASIL',     st: 'success', info: '✅ OTP sudah masuk (kode tidak ditampilkan)' },
  cancel:    { head: '↩️ ORDER DIBATALKAN',   st: 'danger',  info: '↩️ Saldo order dikembalikan' },
  depcreate: { head: '🧾 DEPOSIT DIBUAT',     st: 'primary', info: '⏳ Menunggu pembayaran QRIS' },
  deposit:   { head: '💰 DEPOSIT BERHASIL',   st: 'success', info: '✅ Saldo sudah masuk ke akun' },
  depcancel: { head: '🚫 DEPOSIT DIBATALKAN', st: 'danger',  info: '❌ Dibatalkan sebelum dibayar' }
};
async function tgNotify(k, u, x, m) {
  try {
    const T = TG_TPL[k];
    if (!T || !TG_TOKEN() || !TG_LOG()) return;
    m = m || {};
    let name = u;
    try { const o = JSON.parse(await R('HGET', 'pidx', u)); if (o && o.u) name = o.u; } catch (e) { /* pakai id akun */ }
    const waktu = new Date().toLocaleString('id-ID', { timeZone: 'Asia/Jakarta', day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false });
    const L = [
      '<b>' + T.head + '</b>',
      '<i>' + hesc(m.auto ? '🤖 Batal/gagal di penyedia, saldo dikembalikan otomatis' : T.info) + '</i>',
      '━━━━━━━━━━━━━━━',
      '👤 <b>User</b>  <code>' + hesc(name) + '</code>'
    ];
    if (m.layanan) L.push('📦 <b>Layanan</b>  ' + hesc(m.layanan));
    if (m.lokasi) L.push('🌍 <b>Lokasi</b>  ' + hesc(m.lokasi));
    if (m.nomor) L.push('📞 <b>Nomor</b>  <code>' + hesc(maskNum(m.nomor)) + '</code>');
    if (m.harga != null) L.push('🏷️ <b>Harga</b>  ' + rp(m.harga));
    if (m.nominal != null) L.push('💵 <b>Nominal</b>  ' + rp(m.nominal));
    if (m.diterima != null && Number(m.diterima) !== Number(m.nominal)) L.push('📥 <b>Diterima</b>  ' + rp(m.diterima));
    if (m.id) L.push('🆔 <b>ID</b>  <code>' + hesc(m.id) + '</code>');
    if (x && !Object.keys(m).length) L.push('📝 <b>Info</b>  ' + hesc(x));
    L.push('💰 <b>Saldo user</b>  ' + rp(await bal(u)));
    L.push('🕒 <b>Waktu</b>  ' + waktu + ' WIB');
    L.push('━━━━━━━━━━━━━━━');
    L.push('<blockquote>⚠️ <b>Jangan dibuka di Telegram.</b>\nBuka lewat <b>Chrome / Google</b>.' + (WEB_URL() ? '\n🔗 <code>' + hesc(WEB_URL()) + '</code>' : '') + '</blockquote>');
    const body = { chat_id: TG_LOG(), text: L.join('\n'), parse_mode: 'HTML', disable_web_page_preview: true };
    if (WEB_URL()) body.reply_markup = { inline_keyboard: [[
      { text: '🌐 Buka Web', url: WEB_URL(), style: T.st },
      { text: '📋 Salin Link', copy_text: { text: WEB_URL() }, style: 'primary' }
    ]] };
    const sig = AbortSignal.timeout(3500);
    const send = (bd) => fetch('https://api.telegram.org/bot' + TG_TOKEN() + '/sendMessage', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(bd), signal: sig });
    const r = await send(body);
    if (!r.ok && body.reply_markup) {   // cadangan: kalau tombol berwarna/salin ditolak, kirim ulang dengan tombol polos
      body.reply_markup = { inline_keyboard: [[{ text: '🌐 Buka Web', url: WEB_URL() }]] };
      await send(body);
    }
  } catch (e) { /* log Telegram tidak boleh menggagalkan transaksi */ }
}

/* ---- Pembayaran: buang link penyedia, buat QR di server ---- */
const HIDE = ['snap_token', 'payment_url', 'redirect_url', 'token'];
const isUrl = (v) => typeof v === 'string' && /^(https?:)?\/\//i.test(v.trim());
const isMidtrans = (v) => { try { return /(^|\.)midtrans\.com$/i.test(new URL(String(v).trim()).hostname); } catch (e) { return false; } };
// Buang snap_token & URL penyedia; pay_url hanya lolos jika milik midtrans.com (halaman pembayaran QRIS)
function clean(d) {
  const o = { ...d };
  const pay = isMidtrans(o.pay_url) ? String(o.pay_url).trim() : '';
  HIDE.forEach((k) => delete o[k]);
  delete o.pay_url;
  Object.keys(o).forEach((k) => { if (isUrl(o[k])) delete o[k]; });
  if (pay) o.pay_url = pay;
  return o;
}
// Kalau penyedia memberi qr_link berupa URL: unduh di server, kirim ke browser sebagai data gambar
async function inlineQr(d) {
  const o = { ...d };
  if (isUrl(o.qr_link)) {
    try {
      const ir = await fetch(o.qr_link.trim().replace(/^\/\//, 'https://'));
      const ct = (ir.headers.get('content-type') || '').split(';')[0];
      if (ir.ok && /^image\//i.test(ct)) o.qr_link = 'data:' + ct + ';base64,' + Buffer.from(await ir.arrayBuffer()).toString('base64');
      else o.qr_link = null;
    } catch (e) { o.qr_link = null; }
  }
  return o;
}


/* ---- QR lewat screenshot (Site-Shot): buka halaman bayar di server, pilih QRIS, ambil gambar QR saja ---- */
const SHOT_KEY = () => process.env.SITESHOT_KEY || '3BYBWIJ3SJ4VB5QIFQQRO7TJ2M';
// Skrip ini dijalankan di dalam halaman pembayaran oleh Site-Shot (javascript_code)
const QR_JS = `(function(){
  var n=0,lastClick=0;
  function T(e){return (e.innerText||e.textContent||'').replace(/\\s+/g,' ').trim()}
  function hasQr(){
    return [].slice.call(document.querySelectorAll('img,canvas,svg')).some(function(e){
      var r=e.getBoundingClientRect();
      return r.width>=120&&r.height>=120&&Math.abs(r.width-r.height)<10&&!/logo|icon/i.test((e.getAttribute('class')||'')+(e.getAttribute('alt')||'')+(e.getAttribute('src')||''));
    });
  }
  function clickQris(){
    var all=[].slice.call(document.querySelectorAll('a,button,li,div,span,p')).filter(function(e){var t=T(e);return t&&t.length<45&&/qris/i.test(t)});
    all.sort(function(a,b){return T(a).length-T(b).length});
    var el=all[0];if(!el)return;
    var tg=el.closest('a,button,[role=button],li,[class*=item],[class*=list]')||el;
    try{tg.click()}catch(e){}
  }
  var t=setInterval(function(){
    if(++n>20||hasQr()){clearInterval(t);return}
    if(Date.now()-lastClick>2500){lastClick=Date.now();clickQris()}
  },400);
})();`;

async function shotQr(id) {
  const cached = await R('GET', 'qrimg:' + id);
  if (cached) return JSON.parse(cached);
  const pay = await R('GET', 'pay:' + id);
  if (!pay || !isMidtrans(pay)) return { qr_err: 'Halaman pembayaran tidak tersedia' };
  if (!SHOT_KEY()) return { qr_err: 'SITESHOT_KEY belum diisi' };
  if ((await R('SET', 'qrlock:' + id, '1', 'NX', 'EX', 90)) !== 'OK') return { qr_pending: true };   // sedang dibuat oleh permintaan lain
  let out = {};
  const keys = await shotKeys();
  const st = (await R('INCR', 'shotrr')) % keys.length;
  for (let a = 0; a < Math.min(keys.length, 5); a++) {
  out = {};
  const KEYNOW = keys[(st + a) % keys.length];
  try {
    const p = new URLSearchParams({
      url: pay, userkey: KEYNOW, width: '420', height: '620', format: 'png', response_type: 'json',
      delay_time: '9000', timeout: '50000', fresh_session: '1', javascript_code: QR_JS,
    });
    const r = await fetch('https://api.site-shot.com/?' + p.toString());
    const t = await r.text();
    let j = {}; try { j = JSON.parse(t); } catch (e) { /* bukan JSON */ }
    const im = String(j.image || '');
    if (r.status === 429) { out.qr_err = 'Screenshot ditolak (429): kuota atau batas permintaan Site-Shot tercapai. ' + String(j.error || t || '').replace(/\s+/g, ' ').slice(0, 100); out.wait = 120; }
    else if (j.error || !im) out.qr_err = 'Screenshot: ' + String(j.error || ('HTTP ' + r.status)).slice(0, 100);
    else { out.qr_link = im.startsWith('data:') ? im : 'data:image/png;base64,' + im; out.shot = true; }   // shot: gambar 420x620, dipotong di sisi halaman
  } catch (e) { out.qr_err = 'Gagal mengambil screenshot'; }
  if (out.qr_link || !out.wait) break;   // lanjut ke key berikutnya hanya jika kena 429
  }
  await R('SET', 'qrimg:' + id, JSON.stringify(out), 'EX', out.qr_link ? 3600 : (out.wait || 30));   // gagal: coba lagi setelah 30 detik (429: 2 menit)
  delete out.wait;
  await R('DEL', 'qrlock:' + id);
  return out;
}

async function shotKeys() {
  try { const l = JSON.parse((await R('GET', 'shotkeys')) || '[]'); if (Array.isArray(l) && l.length) return l; } catch (e) { /* pakai bawaan */ }
  return [SHOT_KEY()];
}
const ADMIN = () => process.env.ADMIN_EMAIL || 'ilhamkholif123123@gmail.com';
/* ---- Arena Game: Perak (RATE = rupiah per 1 perak, MIN = minimal tarik, WDMAX = maksimal tarik per hari, DAILY = batas perak didapat per hari, PER = batas per pengiriman) ---- */
const ARENA = { RATE: 1, MIN: 500, WDMAX: 1000, DAILY: 1000, PER: 100 };
/* Pengaturan arena dari panel admin: disimpan di Redis (key arenacfg), hanya admin yang bisa mengubah lewat server. 0 = pakai bawaan ARENA di atas. */
const ARENA_CFG_DEF = { maint: 0, msg: '', wd: 1, wmin: 0, wmax: 0, cap: 0, rw: 1, ls: 1, ann: '', g: {} };
const cfgNum = (v, d, mx) => { v = Number(v); return Number.isFinite(v) && v >= 0 ? Math.min(v, mx) : d; };
function cleanArenaCfg(o) {
  o = o && typeof o === 'object' ? o : {};
  const g = {};
  if (o.g && typeof o.g === 'object') for (const k of Object.keys(o.g).slice(0, 40)) {
    if (!/^[a-z0-9_]{1,20}$/.test(k)) continue;
    const x = o.g[k] || {};
    g[k] = { off: x.off ? 1 : 0, rw: cfgNum(x.rw, 1, 100), ls: cfgNum(x.ls, 1, 100) };
  }
  return { maint: o.maint ? 1 : 0, msg: String(o.msg || '').slice(0, 200), wd: (o.wd === 0 || o.wd === false) ? 0 : 1, wmin: Math.floor(cfgNum(o.wmin, 0, 1e7)), wmax: Math.floor(cfgNum(o.wmax, 0, 1e7)), cap: Math.floor(cfgNum(o.cap, 0, 1e7)), rw: cfgNum(o.rw, 1, 100), ls: cfgNum(o.ls, 1, 100), ann: String(o.ann || '').slice(0, 300), g };
}
async function arenaCfg() {
  try { const r = await R('GET', 'arenacfg'); return r ? { ...ARENA_CFG_DEF, ...cleanArenaCfg(JSON.parse(r)) } : { ...ARENA_CFG_DEF }; } catch (e) { return { ...ARENA_CFG_DEF }; }
}
const arenaLim = (c) => ({ min: c.wmin > 0 ? c.wmin : ARENA.MIN, wdMax: c.wmax > 0 ? c.wmax : ARENA.WDMAX, daily: c.cap > 0 ? c.cap : ARENA.DAILY });

function pick(b) {
  const server = String(b.server || ''), country = String(b.country || ''), produk = String(b.produk || ''), provider = b.provider === undefined || b.provider === null ? '' : String(b.provider);
  if (!/^[1-6]$/.test(server) || !/^[A-Za-z0-9]{1,8}$/.test(country) || !/^[\w.\-]{1,40}$/.test(produk) || !/^[\w.\-]{0,40}$/.test(provider)) throw new HttpErr(400, 'Pilihan layanan tidak valid');
  return { server, country, produk, provider };
}
async function quote(b, u) {
  const o = pick(b);
  const list = await ditz('services', { server: o.server, country: o.country, service: o.produk });
  const item = (Array.isArray(list) ? list : []).find((x) => (String(x.id) === o.produk || String(x.produk) === o.produk) && (!o.provider || String(x.provider) === o.provider));
  if (!item) throw new HttpErr(400, 'Layanan tidak tersedia / stok habis');
  const base = sell(item.price);
  if (!b.voucher) return { o, price: base };
  const r = await vcApply(b.voucher, u, base);
  return { o, price: r.price, vc: r.vc };
}
async function ownOrder(u, id) {
  if (!/^[\w\-]{8,64}$/.test(String(id || ''))) throw new HttpErr(400, 'ID order tidak valid');
  const rec = JSON.parse((await R('GET', 'ord:' + id)) || 'null');
  if (!rec || rec.u !== u) throw new HttpErr(404, 'Order tidak ditemukan');
  return rec;
}

/* ---- Statistik harian per user (grafik dashboard) ---- */
const dayWIB = (t) => new Date(Number(t) + 25200000).toISOString().slice(0, 10);
async function userStat(u, kind, amt) {   // kind: 'o' = order, 'dp' = deposit berhasil
  try {
    const k = 'ust:' + u + ':' + dayWIB(Date.now());
    await R('HINCRBY', k, kind, 1);
    await R('HINCRBY', k, kind + 's', Math.round(Number(amt) || 0));
    await R('EXPIRE', k, 7776000);
    const g = 'gst:' + dayWIB(Date.now());
    await R('HINCRBY', g, kind, 1);
    await R('HINCRBY', g, kind + 's', Math.round(Number(amt) || 0));
    await R('EXPIRE', g, 7776000);
  } catch (e) { /* statistik tidak boleh menggagalkan transaksi */ }
}

/* ---- Indeks profil ringan (tanpa foto) supaya daftar user cepat ---- */
async function lightProfiles() {
  const [a, b] = await Promise.all([R('HLEN', 'prof'), R('HLEN', 'pidx')]);
  if ((Number(a) || 0) > (Number(b) || 0)) {   // isi indeks sekali dari data lama (foto tidak ikut disalin)
    let cur = '0', guard = 0;
    do {
      const r = (await R('HSCAN', 'prof', cur, 'COUNT', 100)) || ['0', []];
      cur = String(r[0]); const arr = r[1] || [], args = [];
      for (let i = 0; i + 1 < arr.length; i += 2) {
        try { const o = JSON.parse(arr[i + 1]); if (o && o.u) args.push(arr[i], JSON.stringify({ u: o.u, e: o.e || '', s: o.s || 0 })); } catch (e) { /* lewati */ }
      }
      if (args.length) await R('HSET', 'pidx', ...args);
    } while (cur !== '0' && ++guard < 400);
  }
  return (await R('HGETALL', 'pidx')) || [];
}

/* ---- Rekap feed ke hitungan harian (evd:), dipakai grafik admin dan grafik toko ---- */
async function ingestFeed() {
  const items = ((await R('LRANGE', 'feed', 0, 49)) || []).map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter((x) => x && x.id && x.t);
  const fresh = await Promise.all(items.map((x) => R('SET', 'evs:' + x.id, '1', 'NX', 'EX', 604800)));
  for (let i = 0; i < items.length; i++) {
    if (fresh[i] !== 'OK') continue;
    const x = items[i], k = 'evd:' + dayWIB(x.t), m = String(x.x || '').match(/Rp ([\d.,]+)/);
    await R('HINCRBY', k, String(x.k || 'lain').slice(0, 12), 1);
    if (x.k === 'deposit' && m) await R('HINCRBY', k, 'sum', parseInt(m[1].replace(/[^\d]/g, ''), 10) || 0);
    await R('EXPIRE', k, 7776000);
  }
}

/* ---- FIX: tandai order yang OTP-nya sudah masuk (otpg:<id>) supaya tidak pernah direfund ---- */
/* ---- Hitung OTP masuk per user (sorted set topotp), tiap order dihitung sekali ---- */
const otpCount = async (id, u) => {
  try {
    if (!u) { const r = JSON.parse((await R('GET', 'ord:' + id)) || 'null'); u = r && r.u; }
    if (!u) return;
    if ((await R('SETNX', 'otpc:' + id, '1')) === 1) { await R('EXPIRE', 'otpc:' + id, 7776000); await R('ZINCRBY', 'topotp', 1, u); }
  } catch (e) { /* hitungan tidak boleh menggagalkan order */ }
};
const markOtp = async (id, u) => { await R('SET', 'otpg:' + id, '1', 'EX', 2592000); await otpCount(id, u); };
const hasOtp = (d) => !!(d && d.otp && String(d.otp).toLowerCase() !== 'waiting');

// FIX: refund diblokir kalau OTP sudah pernah masuk, walau status provider berubah jadi expired/canceled
async function refundOnce(u, id, price) {
  if (await R('GET', 'otpg:' + id)) return false;
  if ((await R('SETNX', 'ref:' + id, '1')) === 1) { await credit(u, price); return true; }
  return false;
}
async function ownDep(u, id) {
  if (!/^[\w\-]{3,64}$/.test(String(id || '')) || (await R('GET', 'dep:' + id)) !== u) throw new HttpErr(404, 'Deposit tidak ditemukan');
}
async function checkDep(u, id) {
  const d = await ditz('deposit/status', { id });
  if (d.status === 'berhasil' && (await R('SETNX', 'cred:' + id, '1')) === 1) { await credit(u, d.total_diterima || d.nominal); await refDeposit(u, d.nominal); await feedPush('deposit', u, 'deposit berhasil Rp ' + Number(d.nominal || 0).toLocaleString('id-ID'), { id, nominal: d.nominal, diterima: d.total_diterima }); await userStat(u, 'dp', d.nominal); }
  return d;
}

const auditLog = async (text) => {
  const t = String(text || '').trim().slice(0, 200);
  if (!t) throw new HttpErr(400, 'Isi catatan');
  await R('LPUSH', 'audit', JSON.stringify({ text: t, t: Date.now() }));
  await R('LTRIM', 'audit', 0, 199);
};

/* ---- Refund otomatis terjadwal (dipanggil Vercel Cron): cek semua order yang masih tertunda ---- */
async function cronRefund() {
  if ((await R('SETNX', 'pend_init', '1')) === 1) {   // sekali: masukkan order lama (masih ada di server) ke daftar tertunda
    let cur = '0', guard = 0;
    do {
      const r = (await R('SCAN', cur, 'MATCH', 'ord:*', 'COUNT', 500)) || ['0', []];
      cur = String(r[0]);
      const ks = (r[1] || []).map((k) => String(k).slice(4));
      if (ks.length) await R('SADD', 'pend', ...ks);
    } while (cur !== '0' && ++guard < 200);
  }
  const ids = ((await R('SMEMBERS', 'pend')) || []).slice(0, 80);
  let refunded = 0, cleaned = 0;
  for (let i = 0; i < ids.length; i += 10) {
    await Promise.all(ids.slice(i, i + 10).map(async (id) => {
      try {
        if (await R('GET', 'ref:' + id)) { await R('SREM', 'pend', id); cleaned++; return; }
        if (await R('GET', 'otpg:' + id)) { await R('SREM', 'pend', id); cleaned++; return; }   // FIX: OTP sudah masuk
        const rec = JSON.parse((await R('GET', 'ord:' + id)) || 'null');
        if (!rec) { await R('SREM', 'pend', id); cleaned++; return; }
        const d = await ditz('status', { id });
        if (hasOtp(d)) { await markOtp(id); await R('SREM', 'pend', id); cleaned++; return; }   // FIX: cek OTP dulu sebelum refund
        if (REFUND.has(String(d.status).toLowerCase())) {
          if ((await R('SETNX', 'ref:' + id, '1')) === 1) {
            await credit(rec.u, rec.price); refunded++;
            await feedPush('cancel', rec.u, 'order batal/gagal, saldo dikembalikan otomatis', { id, harga: rec.price, auto: true });
          }
          await R('SREM', 'pend', id); cleaned++;
        }
      } catch (e) { /* dicek lagi di jadwal berikutnya */ }
    }));
  }
  return { checked: ids.length, refunded, cleaned };
}


/* ---- Stok Admin: baca inbox Gmail lewat IMAP (modul tls bawaan Node, tanpa library tambahan) ---- */
const imapQ = (v) => '"' + String(v).replace(/(["\\])/g, '\\$1') + '"';
function imapRun(user, pass, fn) {
  return new Promise((resolve, reject) => {
    const s = require('tls').connect(993, 'imap.gmail.com', { servername: 'imap.gmail.com' });
    let buf = '', n = 0, cur = null, greeted = false, fin = false;
    const tm = setTimeout(() => end(new Error('Gmail tidak merespons')), 9000);
    const end = (e, v) => { if (fin) return; fin = true; clearTimeout(tm); try { s.destroy(); } catch (x) { /* sudah tertutup */ } e ? reject(e) : resolve(v); };
    const cmd = (line) => new Promise((res, rej) => {
      const tag = 'A' + (++n);
      cur = { res, rej, re: new RegExp('(^|\\r\\n)' + tag + ' (OK|NO|BAD)[^\\r\\n]*\\r\\n') };
      s.write(tag + ' ' + line + '\r\n');
    });
    const go = () => { cmd('LOGIN ' + imapQ(user) + ' ' + imapQ(pass)).then(() => fn(cmd)).then((v) => end(null, v)).catch((e) => end(e)); };
    const pump = () => {
      if (!greeted) { if (buf.indexOf('\r\n') < 0) return; greeted = true; buf = ''; go(); return; }
      if (!cur) return;
      const m = cur.re.exec(buf);
      if (!m) return;
      const out = buf.slice(0, m.index); buf = buf.slice(m.index + m[0].length);
      const c = cur; cur = null;
      if (m[2] === 'OK') c.res(out); else c.rej(new Error('Gmail menolak: ' + m[0].trim().slice(0, 80)));
    };
    s.on('data', (d) => { buf += d.toString('latin1'); pump(); });
    s.on('error', (e) => end(e));
  });
}
// Ambil kode 6 digit dari isi email WhatsApp (subject + isi, header teknis dibuang)
function mailCode(raw) {
  let t = String(raw);
  t = t.replace(/=\?utf-8\?([bq])\?([^?]*)\?=/gi, (m, e, x) => {
    try { return e.toLowerCase() === 'b' ? Buffer.from(x, 'base64').toString('utf8') : x.replace(/_/g, ' ').replace(/=([0-9A-F]{2})/gi, (z, h) => String.fromCharCode(parseInt(h, 16))); } catch (er) { return ''; }
  });
  let dec = '';
  t = t.replace(/Content-Transfer-Encoding:\s*base64[^\r\n]*\r\n(?:[A-Za-z-]+:[^\r\n]*\r\n)*\r\n([A-Za-z0-9+\/=\r\n]+)/gi, (m, b) => { try { dec += '\n' + Buffer.from(b.replace(/\s/g, ''), 'base64').toString('utf8'); } catch (er) { /* lewati */ } return ''; });
  const sj = /^Subject:\s*(.*)$/im.exec(t);
  const i = t.indexOf('\r\n\r\n');
  let body = (i > -1 ? t.slice(i) : t) + '\n' + dec;
  body = body.replace(/=\r?\n/g, '').replace(/=([0-9A-F]{2})/g, (z, h) => String.fromCharCode(parseInt(h, 16))).replace(/<[^>]*>/g, ' ');
  const txt = (sj ? sj[1] : '') + '\n' + body.split(/\r?\n/).filter((l) => !/^(--|[A-Za-z-]+:)/.test(l.trim())).join('\n');
  const a = /\b(\d{3})[- ](\d{3})\b/.exec(txt);
  if (a) return a[1] + a[2];
  const b = /(?:^|[^\d])(\d{6})(?:[^\d]|$)/.exec(txt);
  return b ? b[1] : null;
}
// Cari email kode WhatsApp terbaru yang masuk setelah sinceMs dan belum pernah dipakai
async function saMail(sinceMs) {
  const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  const d = new Date(sinceMs - 86400000);
  const since = String(d.getUTCDate()).padStart(2, '0') + '-' + MON[d.getUTCMonth()] + '-' + d.getUTCFullYear();
  return imapRun(SA_USER(), SA_PASS().replace(/\s+/g, ''), async (cmd) => {
    await cmd('SELECT INBOX');
    const sr = await cmd('UID SEARCH SINCE ' + since + ' FROM "whatsapp"');
    const m = /\* SEARCH([\d ]*)/.exec(sr);
    const uids = (m ? m[1].trim().split(/\s+/).filter(Boolean) : []).slice(-6).reverse();
    for (const uid of uids) {
      const f = await cmd('UID FETCH ' + uid + ' (INTERNALDATE BODY.PEEK[])');
      const dm = /INTERNALDATE "([^"]+)"/.exec(f);
      const t = dm ? Date.parse(dm[1].replace(/^(\d+)-(\w+)-(\d+)/, '$1 $2 $3')) : 0;
      if (!(t >= sinceMs - 2000)) continue;
      if ((await R('SISMEMBER', 'sa:used', uid)) === 1) continue;
      const code = mailCode(f);
      if (code) { await R('SADD', 'sa:used', uid); await R('EXPIRE', 'sa:used', 2592000); return code; }
    }
    return null;
  });
}

/* ---- Layanan tambahan: OTP WhatsApp, Shopee siap pakai, Telegram/WhatsApp siap pakai ----
   Kunci Redis baru (tidak menyentuh data lama): xo:<id> data order, xords:<user> daftar order, xpend set order tertunda. */
function makeExt(h) {
  const { R, ditz, sell, bal, credit, refundOnce, feedPush, fail, REFUND } = h;
  const KINDS = { wa: 'OTP WhatsApp', sp: 'Shopee Siap Pakai', tg: 'Telegram Siap Pakai', tw: 'WhatsApp Siap Pakai', sa: 'Stok Admin' };
  const PATHS = { 'otpwa-services': 'wa', 'shopee-countries': 'sp', 'tg-countries': 'tg' };
  const REASONS = ['registered', 'no_wa_option', 'changed_mind'];
  const low = (v) => String(v == null ? '' : v).toLowerCase();
  const num = (v) => { if (v === null || v === undefined || v === '') return null; const n = Number(v); return Number.isFinite(n) ? n : null; };
  const rows = (d, k) => { const a = Array.isArray(d) ? d : (d && (d[k] || d.data || d.items || d.result)); return Array.isArray(a) ? a : []; };
  const pick = (o, ks) => { for (const k of ks) if (o && o[k] != null && o[k] !== '') return o[k]; return null; };
  const stockOf = (x) => { const v = pick(x, ['stock', 'stok', 'count', 'available', 'qty']); return num(v); };
  const scrub = (d) => { const o = {}; Object.keys(d || {}).forEach((k) => { if (!/api_?key/i.test(k) && k !== 'price') o[k] = d[k]; }); return o; };

  const kindOf = (k) => { if (!KINDS[k]) throw fail(400, 'invalid_param', 'Jenis layanan tidak valid'); return k; };
  const readyKind = (app) => {
    const a = low(app || 'telegram');
    if (a === 'telegram') return 'tg';
    if (a === 'whatsapp') return 'tw';
    throw fail(400, 'invalid_param', 'app harus telegram atau whatsapp');
  };
  const kindOfPath = (path, app) => (path === 'tg-countries' ? readyKind(app) : PATHS[path]);

  const waRows = (d) => rows(d, 'services').map((x) => {
    const src = [x.offers, x.prices, x.options].find(Array.isArray) || (num(x.price) !== null ? [x] : []);
    return {
      id: String(pick(x, ['id', 'service_id']) || ''),
      name: String(pick(x, ['name', 'app_name', 'service_name', 'title', 'id']) || ''),
      free_name: x.free_name === true || x.free_name === 'true' || x.free_name === 1,
      offers: src.map((o) => (o && typeof o === 'object' ? o : { price: o })).filter((o) => num(o.price) !== null)
        .map((o) => ({ base: num(o.price), price: sell(o.price), stock: stockOf(o) }))
    };
  }).filter((x) => x.id);

  const ctRows = (d) => rows(d, 'countries').map((x) => {
    const code = String(pick(x, ['code', 'country', 'id', 'iso']) || '');
    return {
      code,
      name: String(pick(x, ['name', 'country_name', 'nama']) || code),
      flag: pick(x, ['flag', 'emoji']) || '',
      price: sell(x.price),
      stock: stockOf(x),
      on: !(x.on === false || x.on === 'false' || x.on === 0)
    };
  }).filter((x) => x.code);

  async function raw(kind) {
    if (kind === 'wa') return waRows(await ditz('otpwa-services'));
    if (kind === 'sp') return ctRows(await ditz('shopee-countries'));
    return ctRows(await ditz('tg-countries', { app: kind === 'tw' ? 'whatsapp' : 'telegram' }));
  }
  async function list(kind) {
    const l = await raw(kind);
    return kind === 'wa'
      ? l.map((x) => ({ id: x.id, name: x.name, free_name: x.free_name, offers: x.offers.map((o) => ({ price: o.price, stock: o.stock })) }))
      : l;
  }

  async function quote(kind, b, u) {
    const q = await quote0(kind, b);
    if (kind === 'sa' || !b.voucher) return q;
    const r = await vcApply(b.voucher, u, q.price);
    return { ...q, price: r.price, vc: r.vc };
  }
  async function quote0(kind, b) {
    if (kind === 'sa') return saQuote(b);
    const l = await raw(kind);
    if (kind === 'wa') {
      const id = String(b.service_id == null ? '' : b.service_id);
      if (!/^[\w.\-]{1,40}$/.test(id)) throw fail(400, 'invalid_param', 'service_id tidak valid');
      const svc = l.find((x) => x.id === id);
      const price = Math.round(Number(b.price));
      const offer = svc && svc.offers.find((o) => Math.round(o.price) === price);
      if (!offer) throw fail(404, 'service_unavailable', 'Layanan atau harga tidak tersedia, muat ulang daftar');
      if (offer.stock === 0) throw fail(409, 'out_of_stock', 'Stok habis');
      const params = { service_id: svc.id, price: offer.base };
      if (svc.free_name) {
        const nm = String(b.app_name || '').trim();
        if (nm.length < 2 || nm.length > 40) throw fail(400, 'invalid_param', 'app_name wajib diisi (2 sampai 40 karakter) untuk layanan ini');
        params.app_name = nm;
      }
      return { kind, price: offer.price, name: svc.name + (params.app_name ? ' (' + params.app_name + ')' : ''), call: 'otpwa-buy', params };
    }
    const code = String(b.country || '');
    if (!/^[A-Za-z0-9]{1,8}$/.test(code)) throw fail(400, 'invalid_param', 'country tidak valid');
    const row = l.find((x) => low(x.code) === low(code));
    if (!row) throw fail(404, 'service_unavailable', 'Negara tidak tersedia');
    if (!row.on) throw fail(409, 'maintenance', 'Negara ini sedang maintenance');
    if (row.stock === 0) throw fail(409, 'out_of_stock', 'Stok habis');
    return {
      kind, price: row.price, name: KINDS[kind] + ' - ' + row.name,
      call: kind === 'sp' ? 'shopee-buy' : 'tg-buy',
      params: kind === 'sp' ? { country: row.code } : { app: kind === 'tw' ? 'whatsapp' : 'telegram', country: row.code }
    };
  }

  async function own(u, id, only) {
    if (!/^[\w\-]{8,64}$/.test(String(id || ''))) throw fail(400, 'invalid_param', 'ID order tidak valid');
    const rec = JSON.parse((await R('GET', 'xo:' + id)) || 'null');
    if (!rec || rec.u !== u || (only && !only.includes(rec.kind))) throw fail(404, 'not_found', 'Order tidak ditemukan');
    return rec;
  }

  async function buy(u, kind, b) {
    if (kindOf(kind) === 'sa') return saBuy(u, b);
    const q = await quote(kindOf(kind), b, u);
    if (!(q.price > 0)) throw fail(400, 'invalid_param', 'Harga belum tersedia');
    if (q.vc) await vcClaim(u, q.vc.code);
    const left = await R('DECRBY', 'bal:' + u, q.price);
    if (left < 0) { await credit(u, q.price); if (q.vc) await vcRelease(u, q.vc.code); throw fail(402, 'insufficient_balance', 'Saldo tidak cukup', { balance: left + q.price, price: q.price }); }
    let d;
    try { d = await ditz(q.call, q.params); } catch (e) { await credit(u, q.price); if (q.vc) await vcRelease(u, q.vc.code); throw e; }
    const id = String(pick(d, ['id', 'order_id', 'uuid']) || '');
    if (!id) { await credit(u, q.price); if (q.vc) await vcRelease(u, q.vc.code); throw fail(502, 'upstream_invalid', 'Respons penyedia tidak memuat id order'); }
    await R('SET', 'xo:' + id, JSON.stringify({ u, price: q.price, kind, name: q.name, at: Date.now() }), 'EX', 2592000);
    await R('LPUSH', 'xords:' + u, id); await R('LTRIM', 'xords:' + u, 0, 29);
    if (kind !== 'sp') await R('SADD', 'xpend', id);
    await feedPush('order', u, 'order ' + KINDS[kind] + ' Rp ' + q.price.toLocaleString('id-ID'), { id, layanan: q.name, harga: q.price });
    return { ...scrub(d), id, kind, name: q.name, price_sell: q.price, balance: await bal(u) };
  }

  const view = (id, rec, o, extra) => {
    const has = o && Object.keys(o).length > 0;
    const st = low(pick(o, ['status', 'state'])) || (rec.kind === 'sp' ? 'success' : (has ? 'waiting' : 'unknown'));
    let c = pick(o, ['code', 'otp', 'verification_code']);
    if (c != null && low(c) === 'waiting') c = null;
    const n = pick(o, ['number', 'phone', 'nomor']);
    return { id, kind: rec.kind, name: rec.name, status: st, number: n == null ? null : String(n), code: c == null ? null : String(c), price: rec.price, ...extra };
  };

  async function status(u, id, only) {
    const rec = await own(u, id, only);
    if (rec.kind === 'sa') return saStatus(u, id, rec);
    let o;
    if (rec.kind === 'wa') o = rows(await ditz('otpwa-orders'), 'orders').find((x) => String(x.id) === id) || {};
    else if (rec.kind === 'sp') o = await ditz('shopee-code', { id });
    else o = await ditz('status', { id });
    const v = view(id, rec, o);
    let refunded = false;
    // FIX: kalau kode/OTP sudah masuk, tandai dan jangan pernah direfund
    if (v.code && rec.kind !== 'sp') { await R('SET', 'otpg:' + id, '1', 'EX', 2592000); await otpCount(id, rec.u); }
    else if (rec.kind !== 'sp' && REFUND.has(v.status)) { refunded = await refundOnce(rec.u, id, rec.price); await R('SREM', 'xpend', id); }
    if (v.code && rec.kind !== 'sp') {
      if ((await R('SETNX', 'otpf:' + id, '1')) === 1) await feedPush('otp', u, 'OTP masuk, order selesai', { id, layanan: rec.name, harga: rec.price });
      await R('SREM', 'xpend', id);
    }
    return { ...v, refunded: refunded || !!(await R('GET', 'ref:' + id)), balance: await bal(u) };
  }

  async function code(u, id, only) {
    const rec = await own(u, id, only);
    let r = null;
    if (rec.kind === 'wa') r = await ditz('otpwa-code', { id });
    else if (rec.kind !== 'sp') throw fail(400, 'invalid_param', 'Order ini menerima kode otomatis, cukup cek status');
    const s = await status(u, id, only);
    const c = pick(r, ['code', 'otp']);
    if (!s.code && c != null) s.code = String(c);
    return s;
  }

  async function cancel(u, id, reason, only) {
    const rec = await own(u, id, only);
    if (rec.kind === 'sa') return saCancel(u, id, rec);
    if (rec.kind === 'sp') throw fail(400, 'not_cancelable', 'Akun Shopee tidak bisa dibatalkan. Kirim komplain bila ada masalah');
    /* Perbaikan: kalau OTP/kode sudah masuk, order dianggap selesai dan tidak boleh dibatalkan / direfund */
    let got = null;
    if (rec.kind === 'wa') {
      const od = rows(await ditz('otpwa-orders'), 'orders').find((x) => String(x.id) === id) || {};
      got = pick(od, ['code', 'otp', 'verification_code']);
    } else {
      const sd = await ditz('status', { id });
      got = pick(sd, ['otp', 'code']);
    }
    if (got != null && low(got) !== 'waiting') { await R('SET', 'otpg:' + id, '1', 'EX', 2592000); await otpCount(id, rec.u); throw fail(409, 'otp_received', 'OTP sudah masuk, order tidak bisa dibatalkan'); }
    if (rec.kind === 'wa') {
      const r = low(reason || 'changed_mind');
      if (!REASONS.includes(r)) throw fail(400, 'invalid_param', 'reason harus salah satu dari: ' + REASONS.join(', '));
      await ditz('otpwa-cancel', { id, reason: r });
    } else await ditz('cancel', { id });
    const refunded = await refundOnce(rec.u, id, rec.price);
    await R('SREM', 'xpend', id);
    await feedPush('cancel', u, 'order dibatalkan, saldo kembali', { id, layanan: rec.name, harga: rec.price });
    return { id, kind: rec.kind, status: 'canceled', refunded, balance: await bal(u) };
  }

  async function confirm(u, id, only) {
    const rec = await own(u, id, only);
    if (rec.kind !== 'wa') throw fail(400, 'invalid_param', 'Konfirmasi hanya untuk OTP WhatsApp');
    await ditz('otpwa-confirm', { id });
    await R('SREM', 'xpend', id);
    return { id, kind: rec.kind, status: 'confirmed', balance: await bal(u) };
  }

  async function complain(u, id, message, only) {
    const rec = await own(u, id, only);
    if (rec.kind !== 'sp') throw fail(400, 'invalid_param', 'Komplain hanya untuk akun Shopee');
    const m = String(message || '').trim();
    if (m.length < 5 || m.length > 1000) throw fail(400, 'invalid_param', 'message 5 sampai 1000 karakter');
    await ditz('shopee-complain', { id, message: m });
    return { id, sent: true };
  }

  async function orders(u, only) {
    const ids = (await R('LRANGE', 'xords:' + u, 0, 29)) || [];
    const recs = (await Promise.all(ids.map(async (id) => {
      const r = JSON.parse((await R('GET', 'xo:' + id)) || 'null');
      return r && r.u === u ? { id, ...r } : null;
    }))).filter((r) => r && (!only || only.includes(r.kind))).slice(0, 15);
    let wl = null, sl = null;
    const out = [];
    for (const r of recs) {
      let o = {};
      try {
        if (r.kind === 'sa') o = await saView(r.id);
        else if (r.kind === 'wa') { wl = wl || rows(await ditz('otpwa-orders'), 'orders'); o = wl.find((x) => String(x.id) === r.id) || {}; }
        else if (r.kind === 'sp') { sl = sl || rows(await ditz('shopee-orders', { limit: 30 }), 'orders'); o = sl.find((x) => String(x.id) === r.id) || {}; }
      } catch (e) { /* tampilkan data lokal saja */ }
      const v = view(r.id, r, o, { created_at: r.at ? new Date(r.at).toISOString() : null });
      if (r.kind === 'sp') { v.email = pick(o, ['email']); v.password = pick(o, ['password', 'pass']); }
      out.push(v);
    }
    return out;
  }

  // Dipanggil dari cron: kembalikan saldo order tertunda yang batal/gagal/kedaluwarsa walau user tidak membuka halamannya
  async function cronPending() {
    const ids = ((await R('SMEMBERS', 'xpend')) || []).slice(0, 60);
    let refunded = 0, wl = null;
    for (const id of ids) {
      try {
        const rec = JSON.parse((await R('GET', 'xo:' + id)) || 'null');
        if (!rec) { await R('SREM', 'xpend', id); continue; }
        if (await R('GET', 'otpg:' + id)) { await R('SREM', 'xpend', id); continue; }   // FIX: OTP sudah masuk
        let st = '', c = '';
        if (rec.kind === 'wa') {
          wl = wl || rows(await ditz('otpwa-orders'), 'orders');
          const o = wl.find((x) => String(x.id) === id);
          if (!o) continue;
          st = low(o.status); c = pick(o, ['code', 'otp']) || '';
        } else {
          const d = await ditz('status', { id });
          st = low(d.status); c = d.otp && low(d.otp) !== 'waiting' ? d.otp : '';
        }
        if (c) { await R('SET', 'otpg:' + id, '1', 'EX', 2592000); await otpCount(id, rec.u); await R('SREM', 'xpend', id); continue; }   // FIX: cek OTP dulu sebelum refund
        if (REFUND.has(st)) {
          if (await refundOnce(rec.u, id, rec.price)) { refunded++; await feedPush('cancel', rec.u, 'order batal/gagal, saldo dikembalikan otomatis', { id, harga: rec.price, auto: true }); }
          await R('SREM', 'xpend', id);
        }
      } catch (e) { /* dicek lagi di jadwal berikutnya */ }
    }
    return { x_checked: ids.length, x_refunded: refunded, ...(await saCron().catch(() => ({}))) };
  }


  /* ---- Stok Admin: nomor siap pakai dari admin, kode WhatsApp dibaca dari satu Gmail ----
     Redis: sa:items (hash id -> item), sa:wait (id order yang sedang menunggu kode, hanya satu), sao:<id> (status order), sa:pend, sa:used.
     Umur dan harga dihitung dari tanggal (WIB), jadi naik otomatis tanpa cron dan tanpa reset. */
  const SA_UNITS = ['hari', 'minggu', 'bulan', 'tahun'];
  const saTicks = (unit, t0, now) => {
    const a = dayWIB(t0).split('-').map(Number), c = dayWIB(now).split('-').map(Number);
    const days = Math.round((Date.UTC(c[0], c[1] - 1, c[2]) - Date.UTC(a[0], a[1] - 1, a[2])) / 86400000);
    if (days <= 0) return 0;
    if (unit === 'hari') return days;
    if (unit === 'minggu') return Math.floor(days / 7);
    const m = (c[0] - a[0]) * 12 + (c[1] - a[1]) - (c[2] < a[2] ? 1 : 0);
    return Math.max(0, unit === 'bulan' ? m : Math.floor(m / 12));
  };
  const saCalc = (it, now) => { const n = saTicks(it.unit, it.t0, now || Date.now()); return { n, age: it.age0 + n, price: Math.max(0, Math.round(it.p0 + it.step * n)) }; };
  const saPub = (it) => { const c = saCalc(it); return { id: it.id, desc: it.desc, unit: it.unit, age: c.age, price: c.price, step: it.step, mask: maskNum(it.num) }; };
  async function saItems() {
    const hh = (await R('HGETALL', 'sa:items')) || [], o = [];
    for (let i = 1; i < hh.length; i += 2) { try { o.push(JSON.parse(hh[i])); } catch (e) { /* lewati */ } }
    return o;
  }
  const saGet = async (id) => { const r = await R('HGET', 'sa:items', String(id || '')); return r ? JSON.parse(r) : null; };
  const saList = async () => (await saItems()).map(saPub).sort((a, b) => a.price - b.price);
  const saAdminList = async () => (await saItems()).sort((a, b) => b.t0 - a.t0).map((it) => ({ ...saPub(it), num: it.num, t0: it.t0 }));
  const bad = (m) => fail(400, 'invalid_param', m);
  async function saAdd(b) {
    const num = String(b.num || '').replace(/\D/g, ''), unit = String(b.unit || 'hari');
    const age = Math.floor(Number(b.age)), price = Math.round(Number(b.price)), step = Math.round(Number(b.step || 0));
    if (num.length < 8 || num.length > 16) throw bad('Nomor tidak valid');
    if (SA_UNITS.indexOf(unit) < 0) throw bad('Satuan harus hari, minggu, bulan, atau tahun');
    if (!(age >= 0 && age <= 9999)) throw bad('Masa aktif tidak valid');
    if (!(price >= 1 && price <= 10000000)) throw bad('Harga tidak valid');
    if (!(step >= 0 && step <= 1000000)) throw bad('Kenaikan harga tidak valid');
    if ((await saItems()).some((x) => x.num === num)) throw fail(409, 'duplicate', 'Nomor ini sudah ada di stok');
    const it = { id: 's' + Date.now().toString(36) + Math.random().toString(36).slice(2, 5), num, desc: String(b.desc || '').trim().slice(0, 200), unit, age0: age, p0: price, step, t0: Date.now() };
    await R('HSET', 'sa:items', it.id, JSON.stringify(it));
    return { item: { ...saPub(it), num } };
  }
  // Ubah harga / kenaikan / umur / deskripsi tanpa reset: p0 dan age0 digeser supaya nilai SEKARANG sama dengan yang diisi admin
  async function saEdit(b) {
    const it = await saGet(b.id);
    if (!it) throw fail(404, 'not_found', 'Stok tidak ditemukan atau sudah terjual');
    const c = saCalc(it), has = (k) => b[k] !== undefined && b[k] !== null && b[k] !== '';
    if (has('step')) { const v = Math.round(Number(b.step)); if (!(v >= 0 && v <= 1000000)) throw bad('Kenaikan harga tidak valid'); it.step = v; it.p0 = c.price - v * c.n; }
    if (has('price')) { const v = Math.round(Number(b.price)); if (!(v >= 1 && v <= 10000000)) throw bad('Harga tidak valid'); it.p0 = v - it.step * c.n; }
    if (has('age')) { const v = Math.floor(Number(b.age)); if (!(v >= 0 && v <= 9999)) throw bad('Masa aktif tidak valid'); it.age0 = v - c.n; }
    if (b.desc !== undefined) it.desc = String(b.desc).trim().slice(0, 200);
    await R('HSET', 'sa:items', it.id, JSON.stringify(it));
    return { item: { ...saPub(it), num: it.num } };
  }
  const saDel = async (id) => ({ deleted: (await R('HDEL', 'sa:items', String(id || ''))) === 1 });

  async function saQuote(b) {
    const it = await saGet(b.item);
    if (!it) throw fail(409, 'out_of_stock', 'Nomor sudah terjual atau tidak tersedia, muat ulang daftar');
    if (await R('GET', 'sa:wait')) throw fail(409, 'busy', 'Sedang ada pembeli lain yang menunggu kode. Coba lagi beberapa saat.');
    return { kind: 'sa', price: saCalc(it).price, name: 'Stok Admin ' + maskNum(it.num) };
  }
  async function saBuy(u, b) {
    const it = await saGet(b.item);
    if (!it) throw fail(409, 'out_of_stock', 'Nomor sudah terjual atau tidak tersedia, muat ulang daftar');
    const price = saCalc(it).price, name = 'Stok Admin ' + maskNum(it.num);
    if (!(price > 0)) throw bad('Harga belum tersedia');
    const id = 'sa' + Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    // satu email dipakai bersama: hanya satu pembeli boleh menunggu kode pada satu waktu
    if ((await R('SET', 'sa:wait', id, 'NX', 'EX', Math.ceil(SA_WAIT / 1000) + 30)) !== 'OK') throw fail(409, 'busy', 'Sedang ada pembeli lain yang menunggu kode. Coba lagi beberapa saat.');
    const left = await R('DECRBY', 'bal:' + u, price);
    if (left < 0) { await credit(u, price); await R('DEL', 'sa:wait'); throw fail(402, 'insufficient_balance', 'Saldo tidak cukup'); }
    if ((await R('HDEL', 'sa:items', it.id)) !== 1) { await credit(u, price); await R('DEL', 'sa:wait'); throw fail(409, 'out_of_stock', 'Nomor baru saja dibeli orang lain'); }   // klaim atomik: hanya satu pemenang
    const at = Date.now();
    await R('SET', 'xo:' + id, JSON.stringify({ u, price, kind: 'sa', name, at }), 'EX', 2592000);
    await R('SET', 'sao:' + id, JSON.stringify({ item: it, num: it.num, status: 'waiting', code: null }), 'EX', 2592000);
    await R('LPUSH', 'xords:' + u, id); await R('LTRIM', 'xords:' + u, 0, 29);
    await R('SADD', 'sa:pend', id);
    await feedPush('order', u, 'order Stok Admin Rp ' + price.toLocaleString('id-ID'), { id, layanan: name, harga: price });
    return { id, kind: 'sa', name, number: it.num, price_sell: price, balance: await bal(u) };
  }
  async function saRelease(id, rec, s, why) {
    const refunded = await refundOnce(rec.u, id, rec.price);
    if (refunded && s.item) await R('HSET', 'sa:items', s.item.id, JSON.stringify(s.item));   // nomor kembali ke stok
    s.status = why; await R('SET', 'sao:' + id, JSON.stringify(s), 'EX', 2592000);
    if ((await R('GET', 'sa:wait')) === id) await R('DEL', 'sa:wait');
    await R('SREM', 'sa:pend', id);
    return refunded;
  }
  const saState = async (id) => JSON.parse((await R('GET', 'sao:' + id)) || 'null') || { status: 'unknown', code: null };
  const saView = async (id) => { const s = await saState(id); return { status: s.status, number: s.num || null, code: s.code || null }; };
  async function saStatus(u, id, rec) {
    const s = await saState(id);
    if (!s.code && s.status === 'waiting') {
      if (Date.now() - rec.at > SA_WAIT) await saRelease(id, rec, s, 'expired');
      else if ((await R('GET', 'sa:wait')) === id && (await R('SET', 'sa:chk', '1', 'NX', 'PX', 4000)) === 'OK') {   // cek Gmail paling cepat tiap 4 detik, walau banyak yang membuka halaman
        try {
          const c = await saMail(rec.at);
          if (c) {
            s.code = c; s.status = 'success';
            await R('SET', 'sao:' + id, JSON.stringify(s), 'EX', 2592000);
            await R('SET', 'otpg:' + id, '1', 'EX', 2592000);   // kode masuk = order berhasil, tidak boleh direfund
            await otpCount(id, rec.u || u);
            await R('DEL', 'sa:wait'); await R('SREM', 'sa:pend', id);
            if ((await R('SETNX', 'otpf:' + id, '1')) === 1) await feedPush('otp', u, 'OTP masuk, order selesai', { id, layanan: rec.name, harga: rec.price });
          }
        } catch (e) { /* Gmail gagal dibaca, dicoba lagi di polling berikutnya */ }
      }
    }
    return { id, kind: 'sa', name: rec.name, status: s.status, number: s.num || null, code: s.code || null, price: rec.price, refunded: !!(await R('GET', 'ref:' + id)), balance: await bal(u) };
  }
  async function saCancel(u, id, rec) {
    const s = await saState(id);
    if (s.code) throw fail(409, 'otp_received', 'Kode sudah masuk, order tidak bisa dibatalkan');
    const refunded = s.status === 'waiting' ? await saRelease(id, rec, s, 'canceled') : false;
    await feedPush('cancel', u, 'order dibatalkan, saldo kembali', { id, layanan: rec.name, harga: rec.price });
    return { id, kind: 'sa', status: 'canceled', refunded, balance: await bal(u) };
  }
  // Dari cron: order yang melewati batas tunggu dibatalkan, nomor kembali ke stok, saldo dikembalikan
  async function saCron() {
    const ids = ((await R('SMEMBERS', 'sa:pend')) || []).slice(0, 40);
    let expired = 0;
    for (const id of ids) {
      try {
        const rec = JSON.parse((await R('GET', 'xo:' + id)) || 'null'), s = await saState(id);
        if (!rec || s.status !== 'waiting') { await R('SREM', 'sa:pend', id); continue; }
        if (!s.code && Date.now() - rec.at > SA_WAIT) { await saRelease(id, rec, s, 'expired'); expired++; }
      } catch (e) { /* dicek lagi di jadwal berikutnya */ }
    }
    return { sa_checked: ids.length, sa_expired: expired };
  }

  return { saList, saAdminList, saAdd, saEdit, saDel, KINDS, PATHS, kindOf, readyKind, kindOfPath, list, quote, buy, status, code, cancel, confirm, complain, orders, cronPending, guard: own };
}

const X = makeExt({
  R, ditz, sell, bal, credit, feedPush, REFUND,
  refundOnce: async (u, id, p) => {
    if (await R('GET', 'otpg:' + id)) return false;   // FIX: OTP sudah masuk, tidak boleh refund
    return (await R('SETNX', 'ref:' + id, '1')) === 1 ? (await credit(u, p), true) : false;
  },
  fail: (status, code, msg) => new HttpErr(status, msg)
});

/* ---- Voucher & referral (v14) ---- */
const vcNorm = (c) => String(c || '').trim().toUpperCase();
const vcOk = (c) => /^[A-Z0-9_-]{3,40}$/.test(c);
const rpf = (n) => 'Rp ' + Math.round(Number(n) || 0).toLocaleString('id-ID');
async function vcGet(code) {
  const c = vcNorm(code);
  if (!vcOk(c)) throw new HttpErr(400, 'Kode voucher tidak valid');
  const v = JSON.parse((await R('GET', 'vc:' + c)) || 'null');
  if (!v) throw new HttpErr(404, 'Kode voucher tidak ditemukan');
  return v;
}
async function vcCheck(v, u) {   // pemeriksaan ramah (tanpa mengubah data); klaim atomik ada di vcClaim
  if (!v.active) throw new HttpErr(400, 'Voucher sedang tidak aktif');
  if (v.expires_at && new Date(v.expires_at).getTime() < Date.now()) throw new HttpErr(400, 'Voucher sudah kedaluwarsa');
  if (v.max_use && (Number(await R('GET', 'vcn:' + v.code)) || 0) >= v.max_use) throw new HttpErr(400, 'Kuota voucher sudah habis');
  if ((Number(await R('HGET', 'vcu:' + v.code, u)) || 0) >= (v.per_user || 1)) throw new HttpErr(400, 'Voucher ini sudah kamu pakai (batas ' + (v.per_user || 1) + 'x)');
}
async function vcClaim(u, code) {   // klaim atomik: kuota total + kuota per user
  const v = await vcGet(code);
  await vcCheck(v, u);
  const n = Number(await R('INCR', 'vcn:' + v.code));
  if (v.max_use && n > v.max_use) { await R('DECR', 'vcn:' + v.code); throw new HttpErr(400, 'Kuota voucher sudah habis'); }
  const m = Number(await R('HINCRBY', 'vcu:' + v.code, u, 1));
  if (m > (v.per_user || 1)) { await R('HINCRBY', 'vcu:' + v.code, u, -1); await R('DECR', 'vcn:' + v.code); throw new HttpErr(400, 'Voucher ini sudah kamu pakai (batas ' + (v.per_user || 1) + 'x)'); }
  return v;
}
async function vcRelease(u, code) {   // dibatalkan karena order gagal: kuota dikembalikan
  const c = vcNorm(code);
  try { await R('HINCRBY', 'vcu:' + c, u, -1); await R('DECR', 'vcn:' + c); } catch (e) { /* abaikan */ }
}
const vcDesc = (v) => (v.type === 'persen' ? 'Diskon ' + v.amount + '%' + (v.max_discount ? ' (maks ' + rpf(v.max_discount) + ')' : '') : 'Potongan ' + rpf(v.amount)) + (v.min_order ? ', minimal order ' + rpf(v.min_order) : '');
async function vcApply(code, u, price) {   // hitung harga setelah diskon (tanpa klaim)
  const v = await vcGet(code);
  if (v.type === 'saldo') throw new HttpErr(400, 'Voucher ini untuk tukar saldo di menu Deposit, bukan untuk diskon order');
  await vcCheck(v, u);
  if (v.min_order && price < v.min_order) throw new HttpErr(400, 'Voucher ini berlaku untuk order minimal ' + rpf(v.min_order));
  let disc = v.type === 'persen' ? Math.floor(price * v.amount / 100) : Math.round(v.amount);
  if (v.type === 'persen' && v.max_discount) disc = Math.min(disc, v.max_discount);
  disc = Math.max(0, Math.min(disc, price - 1));
  return { price: price - disc, vc: { code: v.code, discount: disc, before: price } };
}
const refDef = { active: false, bonus_inviter: 0, bonus_invitee: 0, mode: 'signup', min_deposit: 0, max_per_user: 0 };
async function refCfg() { return { ...refDef, ...(JSON.parse((await R('GET', 'refcfg')) || 'null') || {}) }; }
async function refCode(u) {
  let c = await R('GET', 'refc:' + u);
  if (c) return c;
  const A = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  for (let i = 0; i < 8; i++) {
    c = Array.from(crypto.randomBytes(6), (x) => A[x % A.length]).join('');
    if ((await R('SETNX', 'refcode:' + c, u)) === 1) { await R('SET', 'refc:' + u, c); return c; }
  }
  throw new HttpErr(500, 'Gagal membuat kode referral, coba lagi');
}
async function refPay(inviter, u, cfg) {
  const a = Math.round(cfg.bonus_inviter) || 0, n = Math.round(cfg.bonus_invitee) || 0;
  if (a > 0) { await credit(inviter, a); await R('HINCRBY', 'refs:' + inviter, 'earned', a); }
  if (n > 0) await credit(u, n);
  await feedPush('referral', u, 'bonus referral cair (pengajak ' + rpf(a) + ', teman ' + rpf(n) + ')', {});
}
async function refDeposit(u, nominal) {   // dipanggil saat deposit pertama berhasil
  try {
    const inviter = await R('GET', 'refpend:' + u);
    if (!inviter) return;
    const cfg = await refCfg();
    if (!cfg.active || cfg.mode !== 'deposit' || Number(nominal) < (cfg.min_deposit || 0)) return;
    if ((await R('SETNX', 'refpaid:' + u, '1')) !== 1) return;
    await R('DEL', 'refpend:' + u);
    await refPay(inviter, u, cfg);
  } catch (e) { /* bonus tidak boleh menggagalkan deposit */ }
}

module.exports = async (req, res) => {
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  const send = (c, o) => { res.statusCode = c; res.end(JSON.stringify(o)); };
  try {
    if (!KEY()) throw new HttpErr(500, 'DITZ_APIKEY belum diisi');

    if (req.method === 'GET' && req.query && req.query.cron) {   // dipanggil Vercel Cron / pinger luar
      const sec = process.env.CRON_SECRET;
      if (!sec) throw new HttpErr(500, 'CRON_SECRET belum diisi di Vercel');
      const given = String((req.headers && req.headers.authorization) || '').replace(/^Bearer\s+/i, '') || String(req.query.secret || '');
      if (given !== sec) throw new HttpErr(401, 'Tidak diizinkan');
      return send(200, { ...(await cronRefund()), ...(await X.cronPending().catch(() => ({}))) });
    }
    if (req.method === 'GET') {
      const q = req.query || {}, path = String(q.path || '');
      if (path === 'stok-admin') { res.setHeader('Cache-Control', 'no-store'); return send(200, await X.saList()); }
      if (!READ.has(path)) throw new HttpErr(400, 'Endpoint tidak diizinkan');
      if (X.PATHS[path]) {   // OTP WhatsApp / Shopee / Telegram-WhatsApp siap pakai: daftar sudah dinormalkan + markup
        const out = await X.list(X.kindOfPath(path, q.app));
        res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
        return send(200, out);
      }
      const p = {};
      for (const k of ['server', 'country', 'service']) if (q[k] !== undefined) p[k] = String(q[k]).slice(0, 40);
      let d = await ditz(path, p);
      if (path === 'services' && Array.isArray(d) && MARKUP()) d = d.map((x) => ({ ...x, price: sell(x.price) }));
      res.setHeader('Cache-Control', 's-maxage=60, stale-while-revalidate=300');
      return send(200, d);
    }
    if (req.method !== 'POST') throw new HttpErr(405, 'Method tidak didukung');

    const b = typeof req.body === 'string' ? JSON.parse(req.body || '{}') : (req.body || {});
    const u = String(b.user || ''), tok = String(b.tok || '');
    if (!/^[a-z0-9_]{3,120}$/.test(u) || !/^[a-f0-9]{32}$/.test(tok)) throw new HttpErr(401, 'Sesi tidak valid, login ulang');
    const h = crypto.createHash('sha256').update(tok).digest('hex');
    if ((await R('SETNX', 'tok:' + u, h)) !== 1 && (await R('GET', 'tok:' + u)) !== h) throw new HttpErr(403, 'Akun ini terikat ke perangkat lain');

    const isAdm = u === kEmail(ADMIN());
    const adminOnly = () => { if (!isAdm) throw new HttpErr(403, 'Khusus admin'); };
    if (!isAdm && (await R('GET', 'ban:' + u))) throw new HttpErr(403, 'Akun kamu diblokir. Hubungi admin.');

    switch (b.action) {
      case 'balance': {
        const out = { balance: await bal(u) };
        if (process.env.ADMIN_EMAIL && u === kEmail(process.env.ADMIN_EMAIL)) out.owner = (await ditz('profile')).balance;
        return send(200, out);
      }
      case 'voucher_check': {
        const v = await vcGet(b.code);
        if (v.type === 'saldo') throw new HttpErr(400, 'Voucher ini untuk tukar saldo di menu Deposit, bukan untuk diskon order');
        await vcCheck(v, u);
        return send(200, { ok: true, type: v.type, desc: vcDesc(v) });
      }
      case 'voucher_redeem': {
        const v = await vcGet(b.code);
        if (v.type !== 'saldo') throw new HttpErr(400, 'Ini voucher diskon: masukkan kodenya di jendela konfirmasi saat order nokos');
        await vcClaim(u, v.code);
        await credit(u, v.amount);
        await feedPush('voucher', u, 'voucher ' + v.code + ' ditukar ' + rpf(v.amount), {});
        return send(200, { ok: true, amount: v.amount, balance: await bal(u) });
      }
      case 'referral_info': {
        const cfg = await refCfg();
        const code = await refCode(u);
        const st = (await R('HMGET', 'refs:' + u, 'invited', 'earned')) || [];
        return send(200, { code, claimed: !!(await R('GET', 'refby:' + u)), invited: Number(st[0]) || 0, earned: Number(st[1]) || 0, config: { active: cfg.active, bonus_inviter: cfg.bonus_inviter, bonus_invitee: cfg.bonus_invitee, mode: cfg.mode, min_deposit: cfg.min_deposit } });
      }
      case 'referral_claim': {
        const cfg = await refCfg();
        if (!cfg.active) throw new HttpErr(400, 'Program referral sedang tidak aktif');
        const c = vcNorm(b.code);
        if (!/^[A-Z0-9]{4,12}$/.test(c)) throw new HttpErr(400, 'Kode referral tidak valid');
        const inviter = await R('GET', 'refcode:' + c);
        if (!inviter) throw new HttpErr(404, 'Kode referral tidak ditemukan');
        if (inviter === u) throw new HttpErr(400, 'Tidak bisa memakai kode sendiri');
        if (await R('GET', 'refby:' + u)) throw new HttpErr(400, 'Kamu sudah memakai kode referral');
        const used = (await Promise.all([R('LLEN', 'deps:' + u), R('LLEN', 'ords:' + u), R('LLEN', 'xords:' + u)])).some((n) => Number(n) > 0);
        if (used) throw new HttpErr(400, 'Kode referral hanya untuk akun baru yang belum pernah deposit atau order');
        if (cfg.max_per_user && (Number(await R('HGET', 'refs:' + inviter, 'invited')) || 0) >= cfg.max_per_user) throw new HttpErr(400, 'Kode ini sudah mencapai batas undangan');
        if ((await R('SETNX', 'refby:' + u, inviter)) !== 1) throw new HttpErr(400, 'Kamu sudah memakai kode referral');
        await R('HINCRBY', 'refs:' + inviter, 'invited', 1); await R('ZINCRBY', 'refrank', 1, inviter);
        if (cfg.mode === 'signup') { if ((await R('SETNX', 'refpaid:' + u, '1')) === 1) await refPay(inviter, u, cfg); }
        else await R('SET', 'refpend:' + u, inviter);
        return send(200, { ok: true, mode: cfg.mode, balance: await bal(u) });
      }
      case 'admin_voucher_list': {
        adminOnly();
        const codes = (await R('SMEMBERS', 'vc:idx')) || [];
        const items = [];
        for (const c of codes) {
          const v = JSON.parse((await R('GET', 'vc:' + c)) || 'null');
          if (v) { v.used = Number(await R('GET', 'vcn:' + c)) || 0; items.push(v); }
        }
        items.sort((a, z) => (z.created || 0) - (a.created || 0));
        return send(200, { items });
      }
      case 'admin_voucher_save': {
        adminOnly();
        const codes = (Array.isArray(b.codes) ? b.codes : []).map(vcNorm).slice(0, 100);
        if (!codes.length || codes.some((c) => !vcOk(c))) throw new HttpErr(400, 'Kode voucher tidak valid (huruf, angka, - dan _ saja, 3-40 karakter)');
        const type = ['saldo', 'persen', 'nominal'].includes(b.type) ? b.type : 'saldo';
        const amount = Math.round(Number(b.amount));
        if (!(amount >= 1) || (type === 'persen' && amount > 100)) throw new HttpErr(400, 'Nilai voucher tidak valid');
        let exp = null;
        if (b.expires_at) { const t = new Date(b.expires_at).getTime(); if (!t) throw new HttpErr(400, 'Masa berlaku tidak valid'); exp = new Date(t).toISOString(); }
        for (const c of codes) if (await R('EXISTS', 'vc:' + c)) throw new HttpErr(400, 'Kode ' + c + ' sudah ada');
        const now = Date.now();
        for (const c of codes) {
          await R('SET', 'vc:' + c, JSON.stringify({ code: c, type, amount, max_use: Math.max(0, Math.round(Number(b.max_use)) || 0), per_user: Math.max(1, Math.round(Number(b.per_user)) || 1), expires_at: exp, min_order: type === 'saldo' ? 0 : Math.max(0, Math.round(Number(b.min_order)) || 0), max_discount: type === 'persen' ? Math.max(0, Math.round(Number(b.max_discount)) || 0) : 0, note: String(b.note || '').slice(0, 80), active: true, created: now }));
          await R('SADD', 'vc:idx', c);
        }
        return send(200, { ok: true, count: codes.length });
      }
      case 'admin_voucher_toggle': {
        adminOnly();
        const v = await vcGet(b.code);
        v.active = !!b.active;
        await R('SET', 'vc:' + v.code, JSON.stringify(v));
        return send(200, { ok: true });
      }
      case 'admin_voucher_delete': {
        adminOnly();
        const c = vcNorm(b.code);
        if (!vcOk(c)) throw new HttpErr(400, 'Kode voucher tidak valid');
        await R('DEL', 'vc:' + c); await R('DEL', 'vcn:' + c); await R('DEL', 'vcu:' + c); await R('SREM', 'vc:idx', c);
        return send(200, { ok: true });
      }
      case 'admin_ref_get': {
        adminOnly();
        const top = [], ids = (await R('ZREVRANGE', 'refrank', 0, 9)) || [];
        for (const k of ids) {
          const st = (await R('HMGET', 'refs:' + k, 'invited', 'earned')) || [];
          let email = '';
          try { const o = JSON.parse((await R('HGET', 'pidx', k)) || 'null'); email = (o && o.e) || ''; } catch (e) { /* abaikan */ }
          top.push({ email, code: (await R('GET', 'refc:' + k)) || '', invited: Number(st[0]) || 0, earned: Number(st[1]) || 0 });
        }
        return send(200, { config: await refCfg(), top });
      }
      case 'admin_ref_set': {
        adminOnly();
        const n = (x) => Math.max(0, Math.round(Number(x)) || 0);
        const cfg = { active: !!b.active, bonus_inviter: n(b.bonus_inviter), bonus_invitee: n(b.bonus_invitee), mode: b.mode === 'deposit' ? 'deposit' : 'signup', min_deposit: n(b.min_deposit), max_per_user: n(b.max_per_user) };
        await R('SET', 'refcfg', JSON.stringify(cfg));
        return send(200, { ok: true, config: cfg });
      }
      case 'x_quote': {   // layanan tambahan (wa / sp / tg / tw)
        const k = X.kindOf(String(b.kind || '')), q = await X.quote(k, b, u);
        return send(200, { price: q.price, name: q.name, discount: q.vc ? q.vc.discount : 0, balance: await bal(u) });
      }
      case 'x_buy': return send(200, await X.buy(u, String(b.kind || ''), b));
      case 'x_status': return send(200, await X.status(u, b.id));
      case 'x_code': return send(200, await X.code(u, b.id));
      case 'x_cancel': return send(200, await X.cancel(u, b.id, b.reason));
      case 'x_confirm': return send(200, await X.confirm(u, b.id));
      case 'x_complain': return send(200, await X.complain(u, b.id, b.message));
      case 'x_orders': return send(200, { items: await X.orders(u), balance: await bal(u) });
      case 'quote': {
        const { price, vc } = await quote(b, u);
        return send(200, { price, discount: vc ? vc.discount : 0, balance: await bal(u) });
      }
      case 'order': {
        const { o, price, vc } = await quote(b, u);
        if (vc) await vcClaim(u, vc.code);
        const left = await R('DECRBY', 'bal:' + u, price);
        if (left < 0) { await credit(u, price); if (vc) await vcRelease(u, vc.code); throw new HttpErr(400, 'Saldo tidak cukup'); }
        let d;
        try {
          const p = { server: o.server, country: o.country, produk: o.produk };
          if (o.provider) p.provider = o.provider;
          if (['1', '6'].includes(o.server)) p.operator = 'any';
          d = await ditz('order', p);
        } catch (e) { await credit(u, price); if (vc) await vcRelease(u, vc.code); throw e; }
        await R('SET', 'ord:' + d.id, JSON.stringify({ u, price }), 'EX', 604800);
        await R('LPUSH', 'ords:' + u, d.id); await R('LTRIM', 'ords:' + u, 0, 9); await R('SADD', 'pend', d.id);
        await userStat(u, 'o', price);
        await feedPush('order', u, 'order dibuat server ' + o.server + ' ' + o.country + '/' + o.produk + ' Rp ' + price.toLocaleString('id-ID'), { id: d.id, layanan: o.produk, lokasi: 'Server ' + o.server + ' · ' + o.country, harga: price, nomor: d.number });
        return send(200, { ...d, price_sell: price, balance: await bal(u) });
      }
      case 'status': {
        const rec = await ownOrder(u, b.id);
        const d = await ditz('status', { id: b.id });
        if (hasOtp(d)) await markOtp(b.id);   // FIX: OTP masuk = order selesai, tidak boleh direfund lagi
        else if (REFUND.has(String(d.status).toLowerCase())) await refundOnce(u, b.id, rec.price);
        if (hasOtp(d) && (await R('SETNX', 'otpf:' + b.id, '1')) === 1) await feedPush('otp', u, 'OTP masuk, order selesai', { id: b.id, harga: rec.price });
        return send(200, { ...d, balance: await bal(u) });
      }
      case 'cancel': {
        const rec = await ownOrder(u, b.id);
        /* Perbaikan: kalau OTP sudah masuk, order dianggap selesai dan tidak boleh dibatalkan / direfund */
        const cur = await ditz('status', { id: b.id });
        if (hasOtp(cur)) { await markOtp(b.id); throw new HttpErr(409, 'OTP sudah masuk, order tidak bisa dibatalkan'); }
        const d = await ditz('cancel', { id: b.id });
        await refundOnce(u, b.id, rec.price);
        await feedPush('cancel', u, 'order dibatalkan, saldo kembali', { id: b.id, harga: rec.price });
        return send(200, { ...d, balance: await bal(u) });
      }
      case 'deposit_create': {
        const nominal = Math.round(Number(b.nominal));
        if (!(nominal >= 1000 && nominal <= 5000000)) throw new HttpErr(400, 'Nominal deposit 1.000 sampai 5.000.000');
        const d = await ditz('deposit/create', { nominal });
        await R('SET', 'dep:' + d.id, u, 'EX', 2592000);
        await R('LPUSH', 'deps:' + u, d.id); await R('LTRIM', 'deps:' + u, 0, 19);
        const out = await inlineQr(d);
        if (isUrl(d.pay_url)) await R('SET', 'pay:' + d.id, d.pay_url, 'EX', 2592000);   // disimpan di server, tidak dikirim ke browser
        await tgNotify('depcreate', u, '', { id: d.id, nominal });
        return send(200, clean(out));
      }
      case 'deposit_status': {
        await ownDep(u, b.id);
        const d = await checkDep(u, b.id);
        const out = await inlineQr(d);
        return send(200, { ...clean(out), balance: await bal(u) });
      }
      case 'deposit_qr': {   // gambar QR dibuat lewat screenshot; hasilnya di-cache
        await ownDep(u, b.id);
        return send(200, await shotQr(b.id));
      }
      case 'deposit_pay': {   // dipanggil hanya jika QR tidak tersedia: beri link halaman bayar milik deposit ini
        await ownDep(u, b.id);
        const url = await R('GET', 'pay:' + b.id);
        if (!url) throw new HttpErr(404, 'Halaman pembayaran tidak tersedia');
        return send(200, { url });
      }
      case 'deposit_cancel': {
        await ownDep(u, b.id);
        const d = await ditz('deposit/cancel', { id: b.id });
        if ((await R('SETNX', 'depc:' + b.id, '1')) === 1) await tgNotify('depcancel', u, '', { id: b.id, nominal: d && d.nominal });
        return send(200, clean(d));
      }
      case 'deposit_history': {
        const ids = (await R('LRANGE', 'deps:' + u, 0, 7)) || [];
        const list = await Promise.all(ids.map((id) => checkDep(u, id).catch(() => null)));
        return send(200, { items: list.filter(Boolean).map((d) => ({ id: d.id, nominal: d.nominal, status: d.status, created_at: d.created_at })), balance: await bal(u) });
      }
      case 'notifs': {
        const l = (await R('LRANGE', 'notifs', 0, 19)) || [];
        return send(200, { items: l.map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
      }
      case 'apikey_info': {
        const m = JSON.parse((await R('GET', 'apiu:' + u)) || 'null');
        return send(200, m ? { has: true, prefix: m.p, created: m.t } : { has: false });
      }
      case 'apikey_create': {   // key hanya ditampilkan sekali; server menyimpan hash-nya saja. Membuat baru = mencabut yang lama
        const key = 'dtz_' + crypto.randomBytes(24).toString('hex'), hh = crypto.createHash('sha256').update(key).digest('hex');
        const old = JSON.parse((await R('GET', 'apiu:' + u)) || 'null');
        if (old && old.h) await R('DEL', 'apik:' + old.h);
        await R('SET', 'apik:' + hh, u);
        await R('SET', 'apiu:' + u, JSON.stringify({ h: hh, p: key.slice(0, 10), t: Date.now() }));
        return send(200, { key, prefix: key.slice(0, 10) });
      }
      case 'apikey_revoke': {
        const old = JSON.parse((await R('GET', 'apiu:' + u)) || 'null');
        if (old && old.h) await R('DEL', 'apik:' + old.h);
        await R('DEL', 'apiu:' + u);
        return send(200, { ok: true });
      }
      case 'feed': {
        const l = (await R('LRANGE', 'feed', 0, 29)) || [];
        return send(200, { items: l.map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
      }
      case 'catalog': return send(200, JSON.parse((await R('GET', 'catalog')) || '{}'));
      case 'buy_product': {   // harga diambil dari katalog di server, bukan dari browser
        const c = JSON.parse((await R('GET', 'catalog')) || 'null');
        const p = c && (c.products || []).find((x) => String(x.id) === String(b.id));
        if (!p) throw new HttpErr(400, 'Produk belum tersinkron di server. Minta admin menyimpan ulang produk.');
        const price = Math.round(Number(p.price));
        if (!(price > 0)) throw new HttpErr(400, 'Harga produk belum diisi');
        const left = await R('DECRBY', 'bal:' + u, price);
        if (left < 0) { await credit(u, price); throw new HttpErr(400, 'Saldo tidak cukup'); }
        return send(200, { balance: left, price, name: p.name });
      }
      case 'arena_get': {   // saldo perak + riwayat penarikan milik user
        const perak = Number(await R('GET', 'prk:' + u)) || 0, ids = (await R('LRANGE', 'prkw:' + u, 0, 9)) || [], items = [];
        for (const id of ids) { try { const r = JSON.parse(await R('GET', 'prkq:' + id)); if (r) items.push(r); } catch (e) { /* lewati */ } }
        const wdUsed = Number(await R('GET', 'prkwd:' + u + ':' + dayWIB(Date.now()))) || 0, cfg = await arenaCfg(), L = arenaLim(cfg);
        return send(200, { perak, items, rate: ARENA.RATE, min: L.min, daily: L.daily, wdMax: L.wdMax, wdLeft: Math.max(0, L.wdMax - wdUsed), admin: isAdm, cfg });
      }
      case 'arena_add': {   // perak dari hasil game, dibatasi per kirim dan per hari
        const n = Math.floor(Number(b.n));
        if (!(n >= 1 && n <= ARENA.PER)) throw new HttpErr(400, 'Jumlah perak tidak valid');
        const dk = 'prkd:' + u + ':' + dayWIB(Date.now()), used = Number(await R('GET', dk)) || 0, add = Math.max(0, Math.min(n, arenaLim(await arenaCfg()).daily - used));
        if (add > 0) { await R('INCRBY', dk, add); await R('EXPIRE', dk, 172800); }
        const perak = add > 0 ? await R('INCRBY', 'prk:' + u, add) : (Number(await R('GET', 'prk:' + u)) || 0);
        return send(200, { added: add, perak });
      }
      case 'arena_sub': {   // perak berkurang saat kalah (tidak bisa di bawah 0)
        const n = Math.floor(Number(b.n));
        if (!(n >= 1 && n <= ARENA.PER)) throw new HttpErr(400, 'Jumlah perak tidak valid');
        let left = await R('DECRBY', 'prk:' + u, n), taken = n;
        if (left < 0) { taken = n + left; await R('INCRBY', 'prk:' + u, -left); left = 0; }
        return send(200, { taken, perak: left });
      }
      case 'arena_wd': {   // ajukan tarik ke saldo: perak dipotong dulu, saldo baru bertambah setelah admin setuju
        const n = Math.floor(Number(b.amount)), cfg = await arenaCfg(), L = arenaLim(cfg);
        if (!cfg.wd && !isAdm) throw new HttpErr(403, 'Penarikan sedang ditutup admin');
        if (!(n >= L.min)) throw new HttpErr(400, 'Minimal tarik ' + L.min + ' perak');
        const wdk = 'prkwd:' + u + ':' + dayWIB(Date.now()), wdUsed = Number(await R('GET', wdk)) || 0;
        if (wdUsed + n > L.wdMax) throw new HttpErr(400, 'Batas tarik harian ' + L.wdMax + ' perak (sisa hari ini ' + Math.max(0, L.wdMax - wdUsed) + ')');
        const left = await R('DECRBY', 'prk:' + u, n);
        if (left < 0) { await R('INCRBY', 'prk:' + u, n); throw new HttpErr(400, 'Perak kamu tidak cukup'); }
        const id = 'w' + Date.now().toString(36) + crypto.randomBytes(3).toString('hex'), rec = { id, u, n, rp: n * ARENA.RATE, st: 'pending', t: Date.now(), d: dayWIB(Date.now()) };
        await R('SET', 'prkq:' + id, JSON.stringify(rec));
        await R('INCRBY', wdk, n); await R('EXPIRE', wdk, 172800);
        await R('LPUSH', 'prkw:' + u, id); await R('LTRIM', 'prkw:' + u, 0, 29);
        await R('LPUSH', 'prkl', id); await R('LTRIM', 'prkl', 0, 199);
        await auditLog('Permintaan tarik perak ' + u + ': ' + n + ' perak = Rp ' + rec.rp);
        return send(200, { perak: left, item: rec });
      }
      case 'arena_cfg': {   // pengaturan arena (maintenance, pengali, pengumuman) untuk semua pemain
        return send(200, { cfg: await arenaCfg() });
      }
      case 'admin_arena_cfg': {   // simpan pengaturan arena, hanya admin
        adminOnly();
        const cfg = cleanArenaCfg(b.cfg);
        await R('SET', 'arenacfg', JSON.stringify(cfg));
        await auditLog('Ubah pengaturan arena: minimal tarik ' + (cfg.wmin || 'bawaan') + ', maks tarik/hari ' + (cfg.wmax || 'bawaan') + ', maks perak/hari ' + (cfg.cap || 'bawaan') + (cfg.maint ? ', maintenance ON' : ''));
        return send(200, { cfg });
      }
      case 'admin_arena_list': {
        adminOnly();
        const ids = (await R('LRANGE', 'prkl', 0, 59)) || [], items = [];
        for (const id of ids) { try { const r = JSON.parse(await R('GET', 'prkq:' + id)); if (r) items.push(r); } catch (e) { /* lewati */ } }
        return send(200, { items });
      }
      case 'admin_arena_decide': {   // setuju = saldo user bertambah, tolak = perak dikembalikan
        adminOnly();
        const id = String(b.id || '');
        if (!/^w[a-z0-9]{6,30}$/.test(id)) throw new HttpErr(400, 'ID tidak valid');
        if ((await R('SETNX', 'prkx:' + id, '1')) !== 1) throw new HttpErr(409, 'Permintaan sudah diproses');
        const r = JSON.parse((await R('GET', 'prkq:' + id)) || 'null');
        if (!r || r.st !== 'pending') throw new HttpErr(404, 'Permintaan tidak ditemukan');
        if (b.ok) { r.st = 'ok'; await credit(r.u, r.rp); } else { r.st = 'no'; await R('INCRBY', 'prk:' + r.u, r.n); if (r.d) await R('DECRBY', 'prkwd:' + r.u + ':' + r.d, r.n); }
        r.dt = Date.now();
        await R('SET', 'prkq:' + id, JSON.stringify(r));
        await auditLog((b.ok ? 'Setujui' : 'Tolak') + ' tarik perak ' + r.u + ': ' + r.n + ' perak (Rp ' + r.rp + ')');
        return send(200, { item: r });
      }
      case 'admin_balance': {
        adminOnly();
        const t = kEmail(b.email), n = Math.round(Number(b.amount));
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        if (!(n >= 1 && n <= 100000000)) throw new HttpErr(400, 'Nominal tidak valid');
        if (b.mode === 'sub') {
          const left = await R('DECRBY', 'bal:' + t, n);
          if (left < 0) { await credit(t, n); throw new HttpErr(400, 'Saldo user kurang dari nominal'); }
          return send(200, { balance: left });
        }
        return send(200, { balance: await credit(t, n) });
      }
      case 'admin_ban': {
        adminOnly();
        const t = kEmail(b.email);
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        if (t === u) throw new HttpErr(400, 'Tidak bisa memblokir akun sendiri');
        if (b.ban) await R('SET', 'ban:' + t, '1'); else await R('DEL', 'ban:' + t);
        return send(200, { ok: true });
      }
      case 'admin_notify': {
        adminOnly();
        const text = String(b.text || '').trim().slice(0, 200);
        if (!text) throw new HttpErr(400, 'Isi notifikasi');
        await R('LPUSH', 'notifs', JSON.stringify({ id: Date.now().toString(36), text, t: Date.now() }));
        await R('LTRIM', 'notifs', 0, 19);
        return send(200, { ok: true });
      }
      case 'admin_keys': {
        adminOnly();
        if (Array.isArray(b.keys)) {
          const ks = [...new Set(b.keys.map((k) => String(k).trim()).filter(Boolean))];
          if (ks.length > 30) throw new HttpErr(400, 'Maksimal 30 key');
          if (ks.some((k) => !/^[\w\-]{8,80}$/.test(k))) throw new HttpErr(400, 'Format key tidak valid');
          if (ks.length) await R('SET', 'shotkeys', JSON.stringify(ks)); else await R('DEL', 'shotkeys');
        }
        const ks = await shotKeys();
        return send(200, { count: ks.length, masked: ks.map((k) => (k.length > 10 ? k.slice(0, 4) + '…' + k.slice(-4) : '••••')) });
      }
      case 'admin_catalog': {
        adminOnly();
        const S = (v, n) => String(v == null ? '' : v).slice(0, n);
        const products = (Array.isArray(b.products) ? b.products : []).slice(0, 200).map((p) => ({ id: S(p.id, 40), name: S(p.name, 60), category: S(p.category, 20), price: Math.max(0, Math.round(Number(p.price) || 0)), desc: S(p.desc, 160) })).filter((p) => p.id && p.name);
        const cats = (Array.isArray(b.cats) ? b.cats : []).slice(0, 30).map((c) => ({ id: S(c.id, 20), label: S(c.label, 24), icon: S(c.icon, 20), emoji: S(c.emoji, 4) })).filter((c) => c.id && c.label);
        // banner dashboard: hanya link http(s), maks 10. Kalau klien tidak mengirim banners, daftar lama dipertahankan.
        let banners;
        if (Array.isArray(b.banners)) {
          banners = b.banners.map((x) => String(x == null ? '' : x).trim().slice(0, 500)).filter((x) => /^https?:\/\/\S+$/i.test(x)).slice(0, 10);
        } else {
          let prev = {}; try { prev = JSON.parse((await R('GET', 'catalog')) || '{}') || {}; } catch (e) {}
          banners = Array.isArray(prev.banners) ? prev.banners : [];
        }
        await R('SET', 'catalog', JSON.stringify({ products, cats, banners }));
        return send(200, { ok: true, count: products.length, banners: banners.length });
      }
      case 'profile_set': {
        const S = (v, n) => String(v == null ? '' : v).slice(0, n);
        const un = S(b.username, 20), em = S(b.email, 80);
        if (!/^[A-Za-z0-9_.]{3,20}$/.test(un)) throw new HttpErr(400, 'Username tidak valid');
        if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(em)) throw new HttpErr(400, 'Email tidak valid');
        let ph = '';
        if (b.photo) {
          ph = String(b.photo);
          if (ph.length > 40000 || !/^data:image\/jpeg;base64,[A-Za-z0-9+\/=]+$/.test(ph)) throw new HttpErr(400, 'Foto tidak valid atau terlalu besar');
        }
        let old = {};
        try { old = JSON.parse(await R('HGET', 'prof', u)) || {}; } catch (e) { /* belum ada */ }
        await R('HSET', 'prof', u, JSON.stringify({ u: un, p: ph, e: em, s: old.s || Date.now() }));
        await R('HSET', 'pidx', u, JSON.stringify({ u: un, e: em, s: old.s || Date.now() }));
        // profil pertama kali dibuat = user baru; jl:<user> memastikan log hanya terkirim sekali
        if (!old.s && (await R('SETNX', 'jl:' + u, '1')) === 1) await tgNotify('join', u, '');
        return send(200, { ok: true });
      }
      case 'profile_list': {   // daftar semua akun untuk chat private: tanpa email, tanpa foto (foto diambil lewat 'profiles')
        const all = await lightProfiles();
        const list = [];
        for (let i = 0; i + 1 < all.length; i += 2) {
          try { const o = JSON.parse(all[i + 1]); if (o && o.u && o.e) list.push({ k: all[i], c: kEmail(o.e), u: String(o.u), s: Number(o.s) || 0 }); } catch (e) { /* lewati */ }
        }
        list.sort((a, b) => b.s - a.s);
        return send(200, { list: list.slice(0, 500) });
      }
      case 'profiles': {   // username + foto untuk semua; email hanya untuk admin; kata sandi tidak pernah disimpan di server
        const ks = (Array.isArray(b.keys) ? b.keys : []).map(String).filter((k) => /^[a-z0-9_]{3,120}$/.test(k)).slice(0, 40);
        const map = {};
        if (ks.length) {
          const r = (await R('HMGET', 'prof', ...ks)) || [];
          ks.forEach((k, i) => { try { const o = JSON.parse(r[i]); if (o) { map[k] = { u: o.u, p: o.p || '' }; if (isAdm) map[k].e = o.e; } } catch (e) { /* kosong */ } });
        }
        return send(200, { map });
      }
      case 'admin_users': {   // semua user: username, email, saldo, waktu join, status ban, perangkat terikat
        adminOnly();
        const all = await lightProfiles();
        const rows = [];
        for (let i = 0; i + 1 < all.length; i += 2) {
          try { const o = JSON.parse(all[i + 1]); if (o && o.u) rows.push({ k: all[i], u: String(o.u), e: String(o.e || ''), s: Number(o.s) || 0 }); } catch (e) { /* lewati */ }
        }
        rows.sort((a, b) => b.s - a.s);
        const list = rows.slice(0, 1000);
        if (list.length) {
          const ks = list.map((x) => x.k);
          const [bals, bans, toks, notes, tags] = await Promise.all([
            R('MGET', ...ks.map((k) => 'bal:' + k)), R('MGET', ...ks.map((k) => 'ban:' + k)), R('MGET', ...ks.map((k) => 'tok:' + k)), R('HMGET', 'unote', ...ks), R('HMGET', 'utag', ...ks)]);
          list.forEach((x, i) => { x.b = Number(bals[i]) || 0; x.x = bans[i] ? 1 : 0; x.d = toks[i] ? 1 : 0; x.n = (notes && notes[i]) || ''; x.g = (tags && tags[i]) || ''; });
        }
        return send(200, { list, total: rows.length });
      }
      case 'admin_user_detail': {
        adminOnly();
        const t = kEmail(b.email);
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        const ids = (await R('LRANGE', 'deps:' + t, 0, 4)) || [];
        const last = await Promise.all(ids.map((id) => ditz('deposit/status', { id }).then((x) => ({ id, n: x.nominal, s: x.status, c: x.created_at })).catch(() => ({ id, s: '?' }))));
        return send(200, { deposits: Number(await R('LLEN', 'deps:' + t)) || 0, apikey: !!(await R('GET', 'apiu:' + t)), last });
      }
      case 'admin_reset_device': {   // lepas ikatan perangkat: user bisa login dari perangkat baru
        adminOnly();
        const t = kEmail(b.email);
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        await R('DEL', 'tok:' + t);
        return send(200, { ok: true });
      }
      case 'admin_notify_clear': {
        adminOnly();
        await R('DEL', 'notifs');
        return send(200, { ok: true });
      }
      case 'admin_system': {   // status server, saldo penyedia, latensi database
        adminOnly();
        const t0 = Date.now(); await R('PING'); const ms = Date.now() - t0;
        let provider = null, perr = '';
        try { provider = (await ditz('profile')).balance; } catch (e) { perr = e.message; }
        const ks = await shotKeys();
        return send(200, { redis_ms: ms, users: Number(await R('HLEN', 'prof')) || 0, provider, provider_error: perr, markup: MARKUP(), shotkeys: ks.length, time: Date.now() });
      }
      case 'admin_audit': {
        adminOnly();
        const l = (await R('LRANGE', 'audit', 0, 99)) || [];
        return send(200, { items: l.map((x) => { try { return JSON.parse(x); } catch (e) { return null; } }).filter(Boolean) });
      }
      case 'admin_audit_add': {
        adminOnly();
        await auditLog(b.text);
        return send(200, { ok: true });
      }
      case 'admin_set_balance': {   // set saldo ke nominal tepat
        adminOnly();
        const t = kEmail(b.email), n = Math.round(Number(b.amount));
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        if (!(n >= 0 && n <= 100000000)) throw new HttpErr(400, 'Nominal tidak valid');
        const cur = await bal(t);
        if (n !== cur) await R('INCRBY', 'bal:' + t, n - cur);
        await auditLog('Set saldo ' + t + ': ' + cur + ' menjadi ' + n + (b.note ? ' (' + String(b.note).slice(0, 60) + ')' : ''));
        return send(200, { balance: n, before: cur });
      }
      case 'admin_bulk_balance': {   // bonus saldo ke banyak user sekaligus
        adminOnly();
        const n = Math.round(Number(b.amount));
        const ks = [...new Set((Array.isArray(b.keys) ? b.keys : []).map(String).filter((k) => /^[a-z0-9_]{3,120}$/.test(k)))].slice(0, 300);
        if (!(n >= 1 && n <= 10000000)) throw new HttpErr(400, 'Nominal tidak valid (1 sampai 10.000.000)');
        if (!ks.length) throw new HttpErr(400, 'Tidak ada user yang dipilih');
        for (let i = 0; i < ks.length; i += 20) await Promise.all(ks.slice(i, i + 20).map((k) => credit(k, n)));
        await auditLog('Bonus saldo massal Rp ' + n.toLocaleString('id-ID') + ' ke ' + ks.length + ' user' + (b.note ? ' (' + String(b.note).slice(0, 60) + ')' : ''));
        return send(200, { count: ks.length });
      }
      case 'admin_note_set': {   // catatan + label per user
        adminOnly();
        const t = kEmail(b.email), note = String(b.note || '').trim().slice(0, 120), tag = ['VIP', 'Reseller', 'Curiga'].includes(b.tag) ? b.tag : '';
        if (!/^[a-z0-9_]{3,120}$/.test(t)) throw new HttpErr(400, 'Email user tidak valid');
        if (note) await R('HSET', 'unote', t, note); else await R('HDEL', 'unote', t);
        if (tag) await R('HSET', 'utag', t, tag); else await R('HDEL', 'utag', t);
        return send(200, { ok: true });
      }
      case 'admin_bulk_ban': {
        adminOnly();
        const ks = [...new Set((Array.isArray(b.keys) ? b.keys : []).map(String).filter((k) => /^[a-z0-9_]{3,120}$/.test(k) && k !== u))].slice(0, 200);
        if (!ks.length) throw new HttpErr(400, 'Tidak ada user yang dipilih');
        for (let i = 0; i < ks.length; i += 20) await Promise.all(ks.slice(i, i + 20).map((k) => (b.ban ? R('SET', 'ban:' + k, '1') : R('DEL', 'ban:' + k))));
        await auditLog((b.ban ? 'Ban massal ' : 'Unban massal ') + ks.length + ' user');
        return send(200, { count: ks.length });
      }
      case 'global_stats': {   // grafik order & deposit seluruh toko (hanya jumlah, tanpa data pribadi)
        const n = 14;
        try { await ingestFeed(); } catch (e) { /* tetap tampilkan data yang ada */ }
        const days = await Promise.all(Array.from({ length: n }, (_, i) => dayWIB(Date.now() - (n - 1 - i) * 86400000)).map(async (dk) => {
          const [g, e] = await Promise.all([R('HGETALL', 'gst:' + dk), R('HGETALL', 'evd:' + dk)]);
          const G = {}, E = {};
          for (let j = 0; g && j + 1 < g.length; j += 2) G[g[j]] = Number(g[j + 1]) || 0;
          for (let j = 0; e && j + 1 < e.length; j += 2) E[e[j]] = Number(e[j + 1]) || 0;
          return { t: dk, o: Math.max(G.o || 0, E.order || 0), dp: Math.max(G.dp || 0, E.deposit || 0) };
        }));
        return send(200, { days });
      }
      case 'sweep': {   // refund otomatis untuk order yang batal/gagal/kedaluwarsa walau user tidak membuka kartu ordernya
        const ids = (await R('LRANGE', 'ords:' + u, 0, 4)) || [];
        let refunded = 0;
        await Promise.all(ids.map(async (id) => {
          try {
            if (await R('GET', 'ref:' + id)) return;
            if (await R('GET', 'otpg:' + id)) return;   // FIX: OTP sudah masuk
            const rec = JSON.parse((await R('GET', 'ord:' + id)) || 'null');
            if (!rec || rec.u !== u) return;
            const d = await ditz('status', { id });
            if (hasOtp(d)) { await markOtp(id); return; }   // FIX: cek OTP dulu sebelum refund
            if (REFUND.has(String(d.status).toLowerCase())) { if ((await R('SETNX', 'ref:' + id, '1')) === 1) { await credit(u, rec.price); refunded++; } }
          } catch (e) { /* lewati, dicek lagi nanti */ }
        }));
        return send(200, { refunded, balance: await bal(u) });
      }
      case 'my_stats': {   // grafik order & deposit milik user sendiri (14 hari, WIB)
        const n = 14;
        const days = await Promise.all(Array.from({ length: n }, (_, i) => dayWIB(Date.now() - (n - 1 - i) * 86400000)).map(async (dk) => {
          const h = (await R('HGETALL', 'ust:' + u + ':' + dk)) || [], o = { t: dk, o: 0, os: 0, dp: 0, dps: 0 };
          for (let j = 0; j + 1 < h.length; j += 2) o[h[j]] = Number(h[j + 1]) || 0;
          return o;
        }));
        return send(200, { days });
      }
      case 'top_users': {   // top 3 user: OTP masuk terbanyak + saldo terbanyak (nama disamarkan, cache 60 detik)
        const hit = await R('GET', 'topu:c');
        if (hit) { try { return send(200, JSON.parse(hit)); } catch (e) { /* hitung ulang */ } }
        const admK = kEmail(ADMIN());
        const pidx = await lightProfiles(), nm = {};
        for (let i = 0; i + 1 < pidx.length; i += 2) { try { const o = JSON.parse(pidx[i + 1]); if (o && o.u) nm[pidx[i]] = String(o.u); } catch (e) { /* lewati */ } }
        if ((await R('SETNX', 'topotp_init', '1')) === 1) {   // sekali: isi hitungan dari order lama yang masih tercatat (10 order terakhir per user)
          try {
            const ks = Object.keys(nm);
            for (let i = 0; i < ks.length; i += 20) {
              await Promise.all(ks.slice(i, i + 20).map(async (k) => {
                const ids = (await R('LRANGE', 'ords:' + k, 0, 9)) || [];
                if (!ids.length) return;
                const got = await R('MGET', ...ids.map((x) => 'otpg:' + x));
                for (let j = 0; j < ids.length; j++) if (got[j]) await otpCount(ids[j], k);
              }));
            }
          } catch (e) { await R('DEL', 'topotp_init'); }
        }
        const z = (await R('ZREVRANGE', 'topotp', 0, 5, 'WITHSCORES')) || [];
        const orders = [];
        for (let i = 0; i + 1 < z.length && orders.length < 3; i += 2) {
          if (z[i] === admK || !nm[z[i]]) continue;
          orders.push({ u: mask(nm[z[i]]), n: Number(z[i + 1]) || 0 });
        }
        const ks = Object.keys(nm).filter((k) => k !== admK).slice(0, 1000);
        const balance = [];
        if (ks.length) {
          const [bals, bans] = await Promise.all([R('MGET', ...ks.map((k) => 'bal:' + k)), R('MGET', ...ks.map((k) => 'ban:' + k))]);
          ks.map((k, i) => ({ k, b: Number(bals[i]) || 0, x: !!bans[i] })).filter((x) => x.b > 0 && !x.x).sort((a, c) => c.b - a.b).slice(0, 3).forEach((x) => balance.push({ u: mask(nm[x.k]), b: x.b }));
        }
        const out = { orders, balance };
        await R('SET', 'topu:c', JSON.stringify(out), 'EX', 60);
        return send(200, out);
      }
      case 'admin_events': {   // rekap order/deposit per hari (WIB), dihimpun dari feed dan disimpan permanen
        adminOnly();
        const day = dayWIB;
        await ingestFeed();
        const n = Math.min(30, Math.max(7, Number(b.days) || 30));
        const days = await Promise.all(Array.from({ length: n }, (_, i) => day(Date.now() - (n - 1 - i) * 86400000)).map(async (dk) => {
          const h = (await R('HGETALL', 'evd:' + dk)) || [], o = { d: dk };
          for (let j = 0; j + 1 < h.length; j += 2) o[h[j]] = Number(h[j + 1]) || 0;
          return o;
        }));
        return send(200, { days });
      }
      case 'admin_sa_list': adminOnly(); return send(200, { items: await X.saAdminList() });
      case 'admin_sa_add': adminOnly(); return send(200, await X.saAdd(b));
      case 'admin_sa_edit': adminOnly(); return send(200, await X.saEdit(b));
      case 'admin_sa_del': adminOnly(); return send(200, await X.saDel(b.id));
      default: throw new HttpErr(400, 'Aksi tidak dikenal');
    }
  } catch (e) {
    send(e.code || 500, { detail: e.message || 'Terjadi kesalahan' });
  }
};
