import 'dotenv/config';
import WebSocket from 'ws';
import { execFile } from 'node:child_process';

const API = process.env.API_URL || 'ws://127.0.0.1:8080';
const TOKEN = process.env.AGENT_TOKEN;
const EXECUTOR = process.env.EXECUTOR_URL || 'http://127.0.0.1:8080/local';
const PLACES = (process.env.AGENT_PLACES || '*').split(',').map(s => s.trim());
const JOIN_WAIT = Number(process.env.JOIN_WAIT_MS || 9000);
const NAME = process.env.AGENT_NAME || 'box-' + Math.random().toString(36).slice(2, 6);

const sleep = ms => new Promise(r => setTimeout(r, ms));

function deepLink(placeId, serverId) {
  const url = 'roblox://placeId=' + placeId + (serverId ? '&gameInstanceId=' + serverId : '');
  if (process.platform === 'win32') execFile('cmd', ['/c', 'start', '', url]);
  else if (process.platform === 'darwin') execFile('open', [url]);
  else execFile('xdg-open', [url]);
}

async function execute(script) {
  const r = await fetch(EXECUTOR + '/execute', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ script, timeout: 20 })
  });
  const text = await r.text();
  if (!r.ok) throw new Error('executor ' + r.status + ': ' + text.slice(0, 200));
  return text;
}

function connect() {
  const ws = new WebSocket(API.replace(/^http/, 'ws') + '/agent?token=' + TOKEN);

  ws.on('open', () => {
    ws.send(JSON.stringify({ type: 'hello', name: NAME, places: PLACES }));
    console.log('[agent] registered', NAME, PLACES.join(','));
  });

  ws.on('message', async raw => {
    let msg; try { msg = JSON.parse(raw); } catch { return; }
    if (msg.type !== 'job') return;

    const { id, placeId, serverId, script } = msg.job;
    const started = Date.now();
    const say = (text, error) => ws.send(JSON.stringify({ type: 'log', jobId: id, text, error }));

    try {
      say('joining ' + placeId + (serverId ? ' / ' + serverId : ''));
      deepLink(placeId, serverId);
      await sleep(JOIN_WAIT);
      say('attached to client, injecting');
      const out = await execute(script);
      if (out.trim()) say(out.trim().slice(0, 4000));
      ws.send(JSON.stringify({ type: 'done', jobId: id, ok: true, ms: Date.now() - started }));
    } catch (e) {
      say(e.message, true);
      ws.send(JSON.stringify({ type: 'done', jobId: id, ok: false, ms: Date.now() - started }));
    }
  });

  ws.on('close', () => setTimeout(connect, 3000));
  ws.on('error', () => {});
}

connect();
setInterval(() => console.log('[agent] alive'), 60_000);