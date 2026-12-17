import { redis, getSession } from '../lib/config.js';

export default async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Method not allowed.' });
  }

  try {
    const address = await getSession(req);

    if (!address) {
      return res.status(401).json({ error: 'Sesi tidak valid.' });
    }

    const keys = await redis.keys('consultant:order:*');
    const orders = [];

    for (const key of keys || []) {
      const raw = await redis.get(key);
      if (!raw) continue;

      const order = typeof raw === 'string' ? JSON.parse(raw) : raw;

      if (order.address !== address) continue;

      orders.push({
        id: order.id,
        name: order.name,
        price: order.price,
        status: order.status,
        createdAt: order.createdAt,
        payment: order.payment
          ? {
              method: order.payment.method,
              submittedAt: order.payment.submittedAt
            }
          : null
      });
    }

    orders.sort((a, b) => b.createdAt - a.createdAt);

    return res.status(200).json({
      success: true,
      orders
    });
  } catch (error) {
    return res.status(500).json({ error: 'Riwayat pesanan gagal dimuat.' });
  }
}
