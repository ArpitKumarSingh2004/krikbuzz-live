import test from 'node:test';
import assert from 'node:assert';
import { spawn } from 'node:child_process';
import WebSocket from 'ws';

test('API and WebSocket contract', async t => {
  const p = spawn('node', ['server.js'], { env: { ...process.env, PORT: '4555', DB: ':memory:', SIM: '0', LLM_KEY: '', ADMIN_EMAIL: 'a@x.io', ADMIN_PASSWORD: 'secret123' } });
  t.after(() => p.kill());
  await new Promise(r => p.stdout.once('data', r));
  const call = async (path, body, token) => {
    const r = await fetch('http://localhost:4555/api' + path, { method: body ? 'POST' : 'GET', headers: token ? { authorization: 'Bearer ' + token } : {}, body: body && JSON.stringify(body) });
    return [r.status, await r.json()];
  };
  assert.equal((await call('/health'))[1].status, 'ok');
  const fan = (await call('/auth/signup', { email: 'f@x.io', password: 'secret123', name: 'Fan' }))[1].token;
  const admin = (await call('/auth/login', { email: 'a@x.io', password: 'secret123' }))[1].token;
  assert.equal((await call('/matches/demo/simulate', {}, fan))[0], 403);
  for (let i = 0; i < 3; i++) await call('/matches/demo/simulate', {}, admin);
  assert.deepEqual((await call('/matches/demo/balls?since=0'))[1].balls.map(b => b.seq), [1,2,3]);
  const ws = new WebSocket('ws://localhost:4555/ws?matchId=demo&since=1'), seen = [];
  await new Promise(done => ws.on('message', d => { const m = JSON.parse(d); if (m.type === 'ball' && seen.push(m.seq) === 2) done(); }));
  ws.close();
  assert.deepEqual(seen, [2,3]);
  const pick = { innings: 1, over: 2, bucket: '6-10' };
  assert.equal((await call('/matches/demo/predictions', pick, fan))[0], 200);
  assert.equal((await call('/matches/demo/predictions', pick, fan))[0], 409);
  assert.equal((await call('/matches/demo/predictions', { ...pick, over: 1 }, fan))[0], 409);
  assert.equal((await call('/matches/demo/chat', { text: 'you idiot' }, fan))[0], 422);
  for (let i = 0; i < 4; i++) await call('/matches/demo/chat', { text: 'go' }, fan);
  assert.equal((await call('/matches/demo/chat', { text: 'go' }, fan))[0], 429);
  assert.match((await call('/matches/demo/ask', { question: 'Who will win?' }, fan))[1].answer, /can't answer/);
});
