import { redis, OWNER_SAI288, getSession } from '../lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const address = await getSession(req);

    if (!address || address !== String(OWNER_SAI288 || '').toUpperCase()) {
      return res.status(403).json({ error: 'Akses khusus pemilik.' });
    }

    const { action, orderId } = req.body || {};

    if (action === 'list') {
      const keys = await redis.keys('consultant:order:*');
      const orders = [];

      for (const key of keys || []) {
        const raw = await redis.get(key);
        if (!raw) continue;

        const order = typeof raw === 'string' ? JSON.parse(raw) : raw;
        orders.push(order);
      }

      orders.sort((a, b) => b.createdAt - a.createdAt);

      return res.status(200).json({
        success: true,
        orders
      });
    }

    if (action === 'approve' || action === 'reject') {
      if (
        typeof orderId !== 'string' ||
        !/^[A-F0-9]{16}$/i.test(orderId)
      ) {
        return res.status(400).json({ error: 'Nomor pesanan tidak valid.' });
      }

      const key = 'consultant:order:' + orderId;
      const raw = await redis.get(key);

      if (!raw) {
        return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
      }

      const order = typeof raw === 'string' ? JSON.parse(raw) : raw;

      if (order.status !== 'payment_submitted') {
        return res.status(409).json({
          error: 'Pesanan belum mengirim bukti pembayaran.'
        });
      }

      order.status = action === 'approve' ? 'paid' : 'payment_rejected';
      order.reviewedAt = Date.now();
      order.reviewedBy = address;

      await redis.set(key, JSON.stringify(order), { ex: 7776000 });

      return res.status(200).json({
        success: true,
        order
      });
    }

    return res.status(400).json({ error: 'Action tidak dikenal.' });
  } catch (error) {
    return res.status(500).json({ error: 'Pengelolaan pesanan gagal.' });
  }
}
