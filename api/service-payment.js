import { redis, getSession } from '../lib/config.js';

const METHODS = ['bitcoin', 'gopay', 'ovo', 'bank'];

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const address = await getSession(req);
    if (!address) {
      return res.status(401).json({ error: 'Sesi tidak valid.' });
    }

    const { orderId, method, reference } = req.body || {};

    if (typeof orderId !== 'string' || !/^[A-F0-9]{16}$/i.test(orderId)) {
      return res.status(400).json({ error: 'Nomor pesanan tidak valid.' });
    }

    if (!METHODS.includes(method)) {
      return res.status(400).json({ error: 'Metode pembayaran tidak tersedia.' });
    }

    if (typeof reference !== 'string' || reference.trim().length < 4 || reference.trim().length > 200) {
      return res.status(400).json({ error: 'Bukti pembayaran wajib diisi.' });
    }

    const key = 'consultant:order:' + orderId;
    const raw = await redis.get(key);

    if (!raw) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }

    const order = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (order.address !== address) {
      return res.status(403).json({ error: 'Pesanan bukan milik akun ini.' });
    }

    if (order.status !== 'pending') {
      return res.status(409).json({ error: 'Status pesanan sudah berubah.' });
    }

    order.payment = {
      method,
      reference: reference.trim(),
      submittedAt: Date.now()
    };

    order.status = 'payment_submitted';

    await redis.set(key, JSON.stringify(order), { ex: 7776000 });

    return res.status(200).json({
      success: true,
      message: 'Bukti pembayaran berhasil dikirim untuk pemeriksaan.',
      order
    });
  } catch (error) {
    return res.status(500).json({ error: 'Pengiriman pembayaran gagal.' });
  }
}
