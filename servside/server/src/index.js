import 'dotenv/config';
import express from 'express';
import cors from 'cors';
import { nanoid } from 'nanoid';
import db from './db.js';
import { mintKey, requireUser, requireAdmin, sha } from './auth.js';
import { attach, submit, subscribe, writeLog, finishJob, queueDepth } from './agents.js';

const app = express();
app.use(cors());
app.use(express.json({ limit: '1mb' }));

const ROBLOX = /^https:\/\/(apis|games|thumbnails)\.roblox\.com\//;

app.get('/health', (req, res) => res.json({ ok: true, queue: queueDepth() }));

app.get('/roblox', async (req, res) => {
  const url = req.query.url;
  if (!url || !ROBLOX.test(url)) return res.status(403).json({ error: 'host not allowed' });
  try {
    const r = await fetch(url, { headers: { accept: 'application/json' } });
    res.set('cache-control', 'max-age=5').type('application/json').status(r.status).send(await r.text());
  } catch {
    res.status(502).json({ error: 'upstream' });
  }
});

app.post('/execute', requireUser, (req, res) => {
  const { placeId, jobId, script } = req.body || {};
  const mode = req.body?.mode === 'agent' ? 'agent' : 'bootstrap';
  if (!placeId || !script) return res.status(400).json({ error: 'placeId and script required' });
  if (String(script).length > 200_000) return res.status(413).json({ error: 'script too large' });

  const user = db.prepare('select credits from users where id = ?').get(req.user.id);
  if (!user || user.credits <= 0) return res.status(402).json({ error: 'no credits' });

  const running = db.prepare("select count(*) c from jobs where user_id = ? and status in ('queued','running')").get(req.user.id).c;
  if (running >= req.user.concurrency) return res.status(429).json({ error: 'concurrency limit' });

  const id = nanoid(14);
  db.prepare('insert into jobs (id, user_id, place_id, job_id, script, status, created, source) values (?,?,?,?,?,?,?,?)')
    .run(id, req.user.id, String(placeId), jobId || null, String(script), 'queued', Date.now(), mode);
  db.prepare('update users set credits = credits - 1 where id = ?').run(req.user.id);

  const queued = submit({ id, user_id: req.user.id, place_id: String(placeId), job_id: jobId, script: String(script) });
  res.json({ jobId: id, queued });
});

app.get('/jobs/:id/logs', (req, res) => {
  const job = db.prepare('select * from jobs where id = ?').get(req.params.id);
  if (!job) return res.status(404).end();

  res.writeHead(200, { 'content-type': 'text/event-stream', 'cache-control': 'no-cache', connection: 'keep-alive' });

  for (const l of db.prepare('select text, error from logs where job_id = ? order by id').all(job.id)) {
    res.write(`data: ${JSON.stringify({ text: l.text, error: !!l.error })}\n\n`);
  }
  if (['done', 'failed'].includes(job.status)) {
    res.write(`data: ${JSON.stringify({ done: true })}\n\n`);
    return res.end();
  }

  const off = subscribe(job.id, payload => {
    res.write(`data: ${JSON.stringify(payload)}\n\n`);
    if (payload.done) { off(); res.end(); }
  });
  req.on('close', off);
});

app.get('/jobs/:id', requireUser, (req, res) => {
  const job = db.prepare('select id, status, ms, error from jobs where id = ? and user_id = ?').get(req.params.id, req.user.id);
  if (!job) return res.status(404).json({ error: 'not found' });
  res.json(job);
});

app.post('/bootstrap/poll', (req, res) => {
  const raw = (req.headers.authorization || '').replace(/^Bearer /, '');
  const key = db.prepare("select k.hash, u.id from keys k join users u on u.id = k.user_id where k.kind = 'bootstrap' and k.hash = ?").get(sha(raw));
  if (!key) return res.status(401).end();

  const job = db.prepare("select * from jobs where user_id = ? and source = 'bootstrap' and status = 'queued' order by created limit 1").get(key.id);
  if (!job) return res.status(204).end();

  db.prepare("update jobs set status = 'running', started = ? where id = ?").run(Date.now(), job.id);
  res.json({ jobId: job.id, script: job.script });
});

app.post('/bootstrap/logs', (req, res) => {
  const raw = (req.headers.authorization || '').replace(/^Bearer /, '');
  const key = db.prepare("select user_id from keys where kind = 'bootstrap' and hash = ?").get(sha(raw));
  if (!key) return res.status(401).end();
  const { jobId, text, error, done, ms } = req.body || {};
  if (text) writeLog(jobId, String(text).slice(0, 4000), !!error);
  if (done) finishJob(jobId, !error, ms, error ? 'script error' : null);
  res.status(204).end();
});

app.post('/admin/keys', requireAdmin, (req, res) => {
  app.get('/admin/keys', (req, res) => {
  if (req.query.token !== process.env.ADMIN_TOKEN) return res.status(401).json({ error: 'no' });
  const userId = nanoid(12);
  db.prepare('insert into users (id, created, credits, concurrency) values (?,?,?,?)')
    .run(userId, Date.now(), Number(process.env.DEFAULT_CREDITS || 250), Number(process.env.MAX_CONCURRENCY || 2));
  res.json({ userId, key: mintKey(userId, req.query.kind === 'bootstrap' ? 'bootstrap' : 'user') });
});
  const kind = req.body?.kind === 'bootstrap' ? 'bootstrap' : 'user';
  let userId = req.body?.userId;
  if (!userId) {
    userId = nanoid(12);
    db.prepare('insert into users (id, created, credits, concurrency) values (?,?,?,?)')
      .run(userId, Date.now(), Number(process.env.DEFAULT_CREDITS || 250), Number(process.env.MAX_CONCURRENCY || 2));
  }
  res.json({ userId, key: mintKey(userId, kind) });
});

app.post('/admin/credits', requireAdmin, (req, res) => {
  const { userId, delta } = req.body || {};
  db.prepare('update users set credits = max(0, credits + ?) where id = ?').run(Number(delta) || 0, userId);
  res.json({ ok: true });
});

app.get('/admin/agents', requireAdmin, (req, res) => res.json(db.prepare('select * from agents').all()));

if (db.prepare('select count(*) c from keys').get().c === 0) {
  const userId = nanoid(12);
  db.prepare('insert into users (id, created, credits, concurrency) values (?,?,?,?)')
    .run(userId, Date.now(), Number(process.env.DEFAULT_CREDITS || 250), Number(process.env.MAX_CONCURRENCY || 2));
  console.log('BOOTSTRAP KEY:', mintKey(userId, 'bootstrap'));
}
const server = app.listen(Number(process.env.PORT || 8080), () => console.log('listening'));
attach(server);