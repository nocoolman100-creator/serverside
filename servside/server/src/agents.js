import { WebSocketServer } from 'ws';
import { nanoid } from 'nanoid';
import db from './db.js';

const agents = new Map();
const waiting = [];
const listeners = new Map();
const timers = new Map();

export function subscribe(jobId, fn) {
  if (!listeners.has(jobId)) listeners.set(jobId, new Set());
  listeners.get(jobId).add(fn);
  return () => listeners.get(jobId)?.delete(fn);
}

function emit(jobId, payload) {
  for (const fn of listeners.get(jobId) || []) fn(payload);
}

export function writeLog(jobId, text, error = false) {
  db.prepare('insert into logs (job_id, text, error, ts) values (?,?,?,?)').run(jobId, text, error ? 1 : 0, Date.now());
  emit(jobId, { text, error });
}

export function finishJob(jobId, ok, ms, error) {
  clearTimeout(timers.get(jobId)); timers.delete(jobId);
  db.prepare('update jobs set status = ?, ended = ?, ms = ?, error = ? where id = ?')
    .run(ok ? 'done' : 'failed', Date.now(), ms || null, error || null, jobId);
  emit(jobId, { done: true, ok });
  setTimeout(() => listeners.delete(jobId), 30_000);
}

function idleAgentFor(placeId) {
  for (const a of agents.values()) {
    if (a.busy) continue;
    if (a.places.includes('*') || a.places.includes(String(placeId))) return a;
  }
  return null;
}

function dispatch() {
  for (let i = 0; i < waiting.length; i++) {
    const job = waiting[i];
    const agent = idleAgentFor(job.place_id);
    if (!agent) continue;
    waiting.splice(i--, 1);
    agent.busy = true;
    db.prepare('update jobs set status = ?, started = ? where id = ?').run('running', Date.now(), job.id);
    agent.ws.send(JSON.stringify({ type: 'job', job: { id: job.id, placeId: job.place_id, serverId: job.job_id, script: job.script } }));
    timers.set(job.id, setTimeout(() => {
      agent.busy = false;
      writeLog(job.id, 'timed out', true);
      finishJob(job.id, false, null, 'timeout');
      dispatch();
    }, Number(process.env.JOB_TIMEOUT_MS || 60000)));
  }
}

export function submit(job) {
  waiting.push(job);
  dispatch();
  return waiting.includes(job);
}

export function queueDepth() { return waiting.length; }

export function attach(server) {
  const wss = new WebSocketServer({ server, path: '/agent' });

  wss.on('connection', (ws, req) => {
    const token = new URL(req.url, 'http://x').searchParams.get('token');
    if (token !== process.env.AGENT_TOKEN) return ws.close(4001, 'bad token');

    const id = nanoid(10);
    const agent = { ws, places: [], busy: false, name: 'agent', lastSeen: Date.now() };
    agents.set(id, agent);
    db.prepare('insert or replace into agents (id, name, places, last_seen, busy) values (?,?,?,?,0)')
      .run(id, agent.name, '', Date.now());

    ws.on('message', raw => {
      let msg; try { msg = JSON.parse(raw); } catch { return; }
      agent.lastSeen = Date.now();

      if (msg.type === 'hello') {
        agent.name = String(msg.name || id).slice(0, 40);
        agent.places = Array.isArray(msg.places) ? msg.places.map(String) : ['*'];
        db.prepare('update agents set name = ?, places = ? where id = ?').run(agent.name, agent.places.join(','), id);
        dispatch();
      }
      if (msg.type === 'log' && msg.jobId) writeLog(msg.jobId, String(msg.text).slice(0, 4000), !!msg.error);
      if (msg.type === 'done' && msg.jobId) {
        agent.busy = false;
        finishJob(msg.jobId, !!msg.ok, Number(msg.ms) || null, msg.ok ? null : 'agent error');
        dispatch();
      }
    });

    ws.on('close', () => { agents.delete(id); dispatch(); });
  });

  setInterval(() => {
    for (const [id, a] of agents) if (Date.now() - a.lastSeen > 45_000) a.ws.terminate();
  }, 15_000);
}