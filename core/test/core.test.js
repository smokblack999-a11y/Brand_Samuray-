const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { DatabaseSync } = require('node:sqlite');
const os = require('node:os');
const path = require('node:path');
const { spawn } = require('node:child_process');

const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'samurai-core-'));
const port = 18000 + Math.floor(Math.random() * 1000);
const API_KEY = 'test-core-api-key-123456';
const WEBHOOK_SECRET = 'test-webhook-secret-123456';

let child;

async function api(pathname, options = {}) {
  return fetch(`http://127.0.0.1:${port}${pathname}`, {
    ...options,
    headers: { 'X-API-Key': API_KEY, ...(options.headers || {}) }
  });
}

test.before(async () => {
  child = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(port),
      DATA_DIR: dataDir,
      AUTO_REPLY: 'false',
      OPENAI_API_KEY: '',
      CORE_API_KEY: API_KEY,
      TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET,
      MAX_MESSAGE_CHARS: '4000'
    },
    stdio: ['ignore', 'pipe', 'pipe']
  });
  let startupOutput = '';
  child.stdout.on('data', chunk => {
    startupOutput = (startupOutput + chunk.toString()).slice(-8000);
  });
  child.stderr.on('data', chunk => {
    startupOutput = (startupOutput + chunk.toString()).slice(-8000);
  });

  await new Promise((resolve, reject) => {
    let settled = false;
    const finish = (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      error ? reject(error) : resolve();
    };
    const timer = setTimeout(() => {
      finish(new Error('server startup timeout; stdout/stderr tail:\\n' + startupOutput));
    }, 10000);
    child.once('error', error => finish(error));
    child.once('exit', (code, signal) => {
      finish(new Error('Core exited before readiness (code=' + code + ', signal=' + signal + '); stdout/stderr tail:\\n' + startupOutput));
    });
    const check = async () => {
      if (settled) return;
      try {
        const r = await fetch(`http://127.0.0.1:${port}/health`);
        if (r.ok) { finish(); return; }
      } catch {}
      if (!settled) setTimeout(check, 100);
    };
    check();
  });
});

test.after(() => child?.kill('SIGTERM'));

test('health endpoint', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/health`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.service, 'SamuraiOS Core');
  assert.equal(body.version, '2.7.0');
});

test('readiness endpoint verifies critical configuration', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/ready`);
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.equal(body.ready, true);
});

test('protected API rejects missing key', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/api/stats`);
  assert.equal(r.status, 401);
});

test('lead analysis persists and stats update', async () => {
  const r = await api('/api/lead/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'Сколько стоит? Хочу купить сегодня' })
  });
  assert.equal(r.status, 200);
  const body = await r.json();
  assert.equal(body.ok, true);
  assert.ok(body.saved.id);
  assert.ok(body.requestId);
  assert.ok(body.lead.score >= 0 && body.lead.score <= 100);

  const stats = await (await api('/api/stats')).json();
  assert.equal(stats.ok, true);
  assert.equal(stats.stats.total, 1);
  assert.equal(stats.stats.completed, 1);

  const leads = await (await api('/api/leads')).json();
  assert.equal(leads.ok, true);
  assert.equal(leads.leads.length, 1);
});

test('message length is bounded before scoring or AI', async () => {
  const r = await api('/api/lead/analyze', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ message: 'x'.repeat(4001) })
  });
  assert.equal(r.status, 400);
  const body = await r.json();
  assert.match(body.error?.message || '', /максимум 4000/);
});

test('OpenAI health reports unconfigured without exposing secrets', async () => {
  const r = await api('/health/openai');
  assert.equal(r.status, 503);
  const body = await r.json();
  assert.equal(body.configured, false);
  assert.equal('apiKey' in body, false);
});

test('Telegram webhook requires secret and deduplicates business messages', async () => {
  const update = {
    business_message: {
      business_connection_id: 'bc-test',
      message_id: 77,
      chat: { id: 123 },
      from: { id: 456 },
      text: 'Хочу купить сегодня'
    }
  };

  const denied = await fetch(`http://127.0.0.1:${port}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': 'wrong-secret' },
    body: JSON.stringify(update)
  });
  assert.equal(denied.status, 401);

  const first = await fetch(`http://127.0.0.1:${port}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    body: JSON.stringify(update)
  });
  assert.equal(first.status, 200);
  assert.ok(first.headers.get('x-request-id'));

  const second = await fetch(`http://127.0.0.1:${port}/api/telegram/webhook`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
    body: JSON.stringify(update)
  });
  assert.equal(second.status, 200);

  await new Promise(resolve => setTimeout(resolve, 100));
  const stats = await (await api('/api/stats')).json();
  assert.equal(stats.stats.total, 2);
  assert.equal(stats.stats.completed, 2);
  assert.equal(stats.stats.processing, 0);
  assert.equal(stats.stats.failed, 0);
  assert.equal(stats.stats.hot + stats.stats.warm + stats.stats.cold, 2);
});

test('Telegram webhook delivery ledger commits even when CRM projection is unreadable', async () => {
  const leadsPath = path.join(dataDir, 'leads.json');
  const original = fs.readFileSync(leadsPath, 'utf8');
  fs.writeFileSync(leadsPath, '{invalid-json');

  try {
    const update = {
      business_message: {
        business_connection_id: 'bc-test',
        message_id: 78,
        chat: { id: 123 },
        from: { id: 456 },
        text: 'Проверка восстановления CRM'
      }
    };
    const response = await fetch(`http://127.0.0.1:${port}/api/telegram/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      body: JSON.stringify(update)
    });
    assert.equal(response.status, 200);

    const db = new DatabaseSync(path.join(dataDir, 'telegram-delivery.sqlite'));
    try {
      const row = db.prepare('SELECT state, lead_seed_json FROM telegram_delivery_events WHERE event_key = ?')
        .get('telegram:bc-test:123:78');
      assert.equal(row.state, 'completed');
      assert.ok(JSON.parse(row.lead_seed_json).id);
    } finally {
      db.close();
    }
  } finally {
    fs.writeFileSync(leadsPath, original);
  }
});

test('Core starts and records webhook when legacy CRM JSON is corrupt', async () => {
  const recoveryDir = fs.mkdtempSync(path.join(os.tmpdir(), 'samurai-core-corrupt-crm-'));
  const recoveryPort = port + 1200;
  fs.writeFileSync(path.join(recoveryDir, 'leads.json'), '{invalid-json');

  const recoveryChild = spawn(process.execPath, ['server.js'], {
    cwd: path.resolve(__dirname, '..'),
    env: {
      ...process.env,
      PORT: String(recoveryPort),
      DATA_DIR: recoveryDir,
      AUTO_REPLY: 'false',
      OPENAI_API_KEY: '',
      CORE_API_KEY: API_KEY,
      TELEGRAM_WEBHOOK_SECRET: WEBHOOK_SECRET
    },
    stdio: 'ignore'
  });

  try {
    let ready = false;
    for (let attempt = 0; attempt < 50; attempt++) {
      if (recoveryChild.exitCode !== null) break;
      try {
        const health = await fetch(`http://127.0.0.1:${recoveryPort}/health`);
        if (health.ok) { ready = true; break; }
      } catch {}
      await new Promise(resolve => setTimeout(resolve, 100));
    }
    assert.equal(ready, true, 'Core did not start with a corrupt CRM projection');

    const update = {
      business_message: {
        business_connection_id: 'bc-recovery',
        message_id: 1,
        chat: { id: 999 },
        from: { id: 888 },
        text: 'Recovery test'
      }
    };
    const response = await fetch(`http://127.0.0.1:${recoveryPort}/api/telegram/webhook`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Telegram-Bot-Api-Secret-Token': WEBHOOK_SECRET },
      body: JSON.stringify(update)
    });
    assert.equal(response.status, 200);

    const db = new DatabaseSync(path.join(recoveryDir, 'telegram-delivery.sqlite'));
    try {
      const row = db.prepare('SELECT state FROM telegram_delivery_events WHERE event_key = ?')
        .get('telegram:bc-recovery:999:1');
      assert.equal(row.state, 'completed');
    } finally {
      db.close();
    }
  } finally {
    recoveryChild.kill('SIGTERM');
    await new Promise(resolve => {
      if (recoveryChild.exitCode !== null) return resolve();
      recoveryChild.once('exit', resolve);
      setTimeout(resolve, 3000);
    });
    fs.rmSync(recoveryDir, { recursive: true, force: true });
  }
});

test('unknown route returns JSON 404', async () => {
  const r = await fetch(`http://127.0.0.1:${port}/does-not-exist`);
  assert.equal(r.status, 404);
  const body = await r.json();
  assert.equal(body.ok, false);
});
