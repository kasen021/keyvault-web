import { Redis } from '@upstash/redis';

const redis = new Redis({
  url: process.env.UPSTASH_REDIS_REST_URL,
  token: process.env.UPSTASH_REDIS_REST_TOKEN,
});

function genId(len = 12) {
  const chars = 'abcdefghijklmnopqrstuvwxyz0123456789';
  let id = '';
  for (let i = 0; i < len; i++) id += chars[Math.floor(Math.random() * chars.length)];
  return id;
}

async function verifyTXID(txid, btcAddress, minSatoshi = 1000) {
  try {
    const res = await fetch(`https://blockstream.info/api/tx/${txid}`);
    if (!res.ok) return { valid: false, reason: 'TXID not found on blockchain.' };
    const tx = await res.json();
    const output = tx.vout?.find(o => o.scriptpubkey_address === btcAddress);
    if (!output) return { valid: false, reason: 'Payment not sent to correct address.' };
    if (output.value < minSatoshi) return { valid: false, reason: 'Payment amount too low.' };
    return { valid: true, satoshi: output.value };
  } catch (e) {
    return { valid: false, reason: 'Could not verify TXID. Try again.' };
  }
}

export default async function handler(req, res) {
  if (req.method !== 'POST') return res.status(405).json({ error: 'Method not allowed' });

  const { action, address, txid, groupId, name, keyType, message, vote } = req.body;

  // CREATE GROUP
  if (action === 'create') {
    if (!address || !txid) return res.status(400).json({ error: 'Missing fields.' });

    const alreadyUsed = await redis.get(`wg:txid:${txid}`);
    if (alreadyUsed) return res.status(400).json({ error: 'TXID already used.' });

    const verify = await verifyTXID(txid, '12EDhTKuQY5yarNA3SJHtL9NmRiAEMZwA3', 500);
    if (!verify.valid) return res.status(400).json({ error: verify.reason });

    const gid = genId(10);
    const inviteCode = genId(16);
    const group = {
      id: gid,
      inviteCode,
      name: name || 'Whisper Group',
      owner: address,
      members: [address],
      keyTypes: { [address]: keyType || 'odd' },
      locked: false,
      hidden: false,
      createdAt: Date.now(),
      storage: 0,
      maxStorage: 2147483648,
      lockVotes: {},
      hideVotes: {},
      messages: [],
    };

    await redis.set(`wg:txid:${txid}`, gid);
    await redis.set(`wg:group:${gid}`, JSON.stringify(group));
    await redis.set(`wg:invite:${inviteCode}`, gid);
    await redis.lpush(`wg:member:${address}`, gid);

    return res.status(200).json({
      success: true,
      groupId: gid,
      inviteCode,
      inviteLink: `https://keyvault-web-five.vercel.app/whisper?invite=${inviteCode}`,
    });
  }

  // JOIN GROUP
  if (action === 'join') {
    if (!address || !req.body.inviteCode) return res.status(400).json({ error: 'Missing fields.' });
    const gid = await redis.get(`wg:invite:${req.body.inviteCode}`);
    if (!gid) return res.status(404).json({ error: 'Invalid invite link.' });
    const raw = await redis.get(`wg:group:${gid}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (group.locked) return res.status(403).json({ error: 'Group is locked. No new members allowed.' });
    if (group.members.includes(address)) return res.status(400).json({ error: 'Already a member.' });
    group.members.push(address);
    group.keyTypes[address] = keyType || 'odd';
    await redis.set(`wg:group:${gid}`, JSON.stringify(group));
    await redis.lpush(`wg:member:${address}`, gid);
    return res.status(200).json({ success: true, groupId: gid, name: group.name, members: group.members.length });
  }

  // SEND MESSAGE
  if (action === 'send') {
    if (!address || !groupId || !message) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    if (group.hidden) return res.status(403).json({ error: 'Conversation is hidden.' });
    const msgBytes = Buffer.byteLength(message, 'utf8');
    if (group.storage + msgBytes > group.maxStorage) return res.status(400).json({ error: 'Storage limit reached.' });
    const msg = { id: genId(8), from: address, text: message, ts: Date.now() };
    group.messages.push(msg);
    group.storage += msgBytes;
    if (group.messages.length > 500) group.messages = group.messages.slice(-500);
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, messageId: msg.id });
  }

  // GET MESSAGES
  if (action === 'messages') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    return res.status(200).json({
      success: true,
      name: group.name,
      members: group.members.length,
      locked: group.locked,
      hidden: group.hidden,
      messages: group.hidden ? [] : group.messages.slice(-100),
      storageUsed: group.storage,
      storageMax: group.maxStorage,
    });
  }

  // VOTE LOCK (semua anggota harus setuju)
  if (action === 'vote_lock') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    if (group.locked) return res.status(400).json({ error: 'Already locked.' });
    group.lockVotes[address] = vote === true;
    const totalMembers = group.members.length;
    const yesVotes = Object.values(group.lockVotes).filter(v => v).length;
    const noVotes = Object.values(group.lockVotes).filter(v => !v).length;
    if (noVotes > 0) {
      group.lockVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: 'reset', reason: 'Someone voted No. Votes reset.' });
    }
    if (yesVotes === totalMembers) {
      group.locked = true;
      group.lockVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: 'locked', message: 'Group is now locked.' });
    }
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, status: 'pending', yes: yesVotes, total: totalMembers });
  }

  // VOTE HIDE (mayoritas dari total anggota)
  if (action === 'vote_hide') {
    if (!address || !groupId) return res.status(400).json({ error: 'Missing fields.' });
    const raw = await redis.get(`wg:group:${groupId}`);
    if (!raw) return res.status(404).json({ error: 'Group not found.' });
    const group = JSON.parse(raw);
    if (!group.members.includes(address)) return res.status(403).json({ error: 'Not a member.' });
    group.hideVotes[address] = vote === true;
    const totalMembers = group.members.length;
    const yesVotes = Object.values(group.hideVotes).filter(v => v).length;
    const majority = Math.floor(totalMembers / 2) + 1;
    if (yesVotes >= majority) {
      group.hidden = !group.hidden;
      group.hideVotes = {};
      await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
      return res.status(200).json({ success: true, status: group.hidden ? 'hidden' : 'visible' });
    }
    await redis.set(`wg:group:${groupId}`, JSON.stringify(group));
    return res.status(200).json({ success: true, status: 'pending', yes: yesVotes, needed: majority, total: totalMembers });
  }

  // MY GROUPS
  if (action === 'my_groups') {
    if (!address) return res.status(400).json({ error: 'Missing address.' });
    const gids = await redis.lrange(`wg:member:${address}`, 0, 20);
    const groups = [];
    for (const gid of gids) {
      const raw = await redis.get(`wg:group:${gid}`);
      if (raw) {
        const g = JSON.parse(raw);
        groups.push({ id: g.id, name: g.name, members: g.members.length, locked: g.locked, hidden: g.hidden });
      }
    }
    return res.status(200).json({ success: true, groups });
  }

  return res.status(400).json({ error: 'Unknown action.' });
}
