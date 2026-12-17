import { redis, getSession } from '../lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'POST') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const address = await getSession(req);

    if (!address) {
      return res.status(401).json({ error: 'Sesi tidak valid.' });
    }

    const { orderId } = req.body || {};

    if (
      typeof orderId !== 'string' ||
      !/^[A-F0-9]{16}$/i.test(orderId)
    ) {
      return res.status(400).json({ error: 'Nomor pesanan tidak valid.' });
    }

    const raw = await redis.get('consultant:order:' + orderId);

    if (!raw) {
      return res.status(404).json({ error: 'Pesanan tidak ditemukan.' });
    }

    const order = typeof raw === 'string' ? JSON.parse(raw) : raw;

    if (order.address !== address) {
      return res.status(403).json({ error: 'Pesanan bukan milik akun ini.' });
    }

    return res.status(200).json({
      success: true,
      order: {
        id: order.id,
        name: order.name,
        price: order.price,
        status: order.status,
        payment: order.payment
          ? {
              method: order.payment.method,
              submittedAt: order.payment.submittedAt
            }
          : null,
        createdAt: order.createdAt,
        reviewedAt: order.reviewedAt || null
      }
    });
  } catch (error) {
    return res.status(500).json({ error: 'Status pesanan gagal dimuat.' });
  }
}
