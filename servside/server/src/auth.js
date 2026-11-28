import crypto from 'node:crypto';
import db from './db.js';

export const sha = s => crypto.createHash('sha256').update(s).digest('hex');
const hits = new Map();

export function mintKey(userId, kind = 'user') {
  const raw = (kind === 'bootstrap' ? 'bs_live_' : 'ss_live_') + crypto.randomBytes(24).toString('hex');
  db.prepare('insert into keys (hash, user_id, kind, created) values (?,?,?,?)')
    .run(sha(raw), userId, kind, Date.now());
  return raw;
}

export function userFromKey(raw) {
  if (!raw) return null;
  const row = db.prepare('select k.hash, k.kind, u.id, u.credits, u.concurrency from keys k join users u on u.id = k.user_id where k.hash = ?').get(sha(raw));
  if (!row) return null;
  db.prepare('update keys set last_used = ? where hash = ?').run(Date.now(), row.hash);
  return row;
}

function rateLimited(userId, max = 30) {
  const now = Date.now();
  const bucket = (hits.get(userId) || []).filter(t => now - t < 60_000);
  if (bucket.length >= max) { hits.set(userId, bucket); return true; }
  bucket.push(now); hits.set(userId, bucket);
  return false;
}

export function requireUser(req, res, next) {
  const raw = (req.headers.authorization || '').replace(/^Bearer /, '') || req.query.key;
  const user = userFromKey(raw);
  if (!user) return res.status(401).json({ error: 'bad key' });
  if (rateLimited(user.id)) return res.status(429).json({ error: 'rate limited' });
  req.user = user;
  next();
}

export function requireAdmin(req, res, next) {
  if (req.headers['x-admin-token'] !== process.env.ADMIN_TOKEN) return res.status(401).json({ error: 'no' });
  next();
}