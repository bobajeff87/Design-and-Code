// TradingView -> Alpaca PAPER bot. Node 22+, no dependencies.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { createDryBroker } = require('./dryrun');

const BASE = 'https://paper-api.alpaca.markets'; // paper only, on purpose

function config(env) {
  const c = {
    dry: env.DRY_RUN !== 'false', // dry run unless switched off
    key: env.ALPACA_KEY, secret: env.ALPACA_SECRET, pass: env.PASSPHRASE,
    symbols: (env.SYMBOLS || '').split(',').map(s => s.trim().toUpperCase()).filter(Boolean),
    order: Number(env.ORDER_DOLLARS), cap: Number(env.MAX_PER_STOCK), loss: Number(env.DAILY_LOSS_LIMIT),
  };
  if ((!c.dry && (!c.key || !c.secret)) || !c.pass || c.pass.length < 16) throw new Error('Set keys and a PASSPHRASE of 16+ characters');
  if (!c.symbols.length || ![c.order, c.cap, c.loss].every(n => n > 0)) throw new Error('Set SYMBOLS and positive dollar limits');
  return c;
}

function createBot(c, { fetchFn, file = c.dry ? 'dry-state.json' : 'state.json', now = Date.now, dry } = {}) {
  if (c.dry) dry = dry || createDryBroker({ now });
  fetchFn = fetchFn || (c.dry ? dry.fetchFn : fetch);
  const state = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { halted: false, seen: [], log: [] };
  const save = () => fs.writeFileSync(file, JSON.stringify(state));
  const note = (msg) => { if (c.dry) msg = '[DRY] ' + msg;
    state.log = [{ at: new Date(now()).toISOString(), msg }, ...state.log].slice(0, 100); save(); return msg; };

  async function api(path, method = 'GET', body) {
    const r = await fetchFn(BASE + path, {
      method, signal: AbortSignal.timeout(10000),
      headers: { 'APCA-API-KEY-ID': c.key, 'APCA-API-SECRET-KEY': c.secret, 'Content-Type': 'application/json' },
      body: body && JSON.stringify(body),
    });
    if (r.status === 404 && path.startsWith('/v2/positions/')) return null;
    if (!r.ok) throw new Error(`Alpaca ${r.status}: ${await r.text()}`);
    return r.status === 204 ? null : r.json();
  }

  async function cancelOpen(filter) {
    const open = await api('/v2/orders?status=open&limit=500');
    for (const o of open.filter(filter)) await api('/v2/orders/' + o.id, 'DELETE');
  }

  async function trade({ id, symbol, action, time, price }) {
    if (dry) dry.setPrice(symbol, price);
    symbol = String(symbol || '').toUpperCase();
    action = String(action || '').toLowerCase();
    if (!id || !['buy', 'sell'].includes(action)) return note('Rejected: bad alert');
    if (state.halted) return note(`Blocked ${action} ${symbol}: bot is stopped`);
    if (!c.symbols.includes(symbol)) return note(`Rejected: ${symbol} is not in SYMBOLS`);
    if (state.seen.includes(id)) return note(`Ignored repeat ${id}`);
    if (!(Math.abs(now() - Date.parse(time)) < 60000)) return note(`Rejected: stale or missing time (${symbol})`);
    state.seen = [...state.seen, id].slice(-500); save();
    if (!(await api('/v2/clock')).is_open) return note(`Skipped ${action} ${symbol}: market closed`);
    const position = await api('/v2/positions/' + symbol);

    if (action === 'sell') {
      await cancelOpen(o => o.symbol === symbol);
      if (!position) return note(`Nothing to sell: ${symbol}`);
      await api('/v2/positions/' + symbol, 'DELETE');
      return note(`SELL all ${symbol} sent`);
    }

    const account = await api('/v2/account');
    if (Number(account.equity) - Number(account.last_equity) <= -c.loss) return note(`Blocked buy ${symbol}: daily loss limit`);
    const pending = (await api('/v2/orders?status=open&limit=500'))
      .filter(o => o.symbol === symbol && o.side === 'buy')
      .reduce((sum, o) => sum + Number(o.notional || c.order), 0);
    const held = position ? Number(position.market_value) : 0;
    if (held + pending + c.order > c.cap) return note(`Blocked buy ${symbol}: would exceed cap`);
    if (state.halted) return note(`Blocked buy ${symbol}: bot is stopped`);
    await api('/v2/orders', 'POST', {
      symbol, side: 'buy', type: 'market', time_in_force: 'day', notional: String(c.order),
      client_order_id: crypto.createHash('sha256').update(id).digest('hex').slice(0, 40),
    });
    return note(`BUY $${c.order} ${symbol} sent`);
  }

  // One alert at a time, so two quick buys cannot both slip under the cap.
  let queue = Promise.resolve();
  const handle = (alert) => (queue = queue.then(() => trade(alert)).catch(e => note('Error: ' + e.message)));

  async function stop() {
    state.halted = true; note('STOPPED');
    await cancelOpen(o => o.side === 'buy');
  }
  const resume = () => { state.halted = false; note('Resumed'); };
  return { handle, stop, resume, state, dry: c.dry };
}

const same = (a, b) => {
  const h = s => crypto.createHash('sha256').update(String(s)).digest();
  return crypto.timingSafeEqual(h(a), h(b));
};

// Public side: only this port goes through the tunnel.
function webhookServer(c, bot) {
  return http.createServer((req, res) => {
    const end = code => { res.writeHead(code).end(); };
    if (req.method !== 'POST' || req.url !== '/webhook') return end(404);
    let body = '';
    req.on('data', d => { body += d; if (body.length > 4096) req.destroy(); });
    req.on('end', () => {
      let alert;
      try { alert = JSON.parse(body); } catch { return end(400); }
      if (!alert || !same(alert.passphrase, c.pass)) return end(401);
      end(200); // answer first: TradingView gives up after 3 seconds
      bot.handle(alert);
    });
  });
}

// Private side: your computer only.
function adminServer(bot, port) {
  const page = `<!doctype html><meta charset="utf-8"><title>Paper bot</title>
<body style="font-family:sans-serif;max-width:40rem;margin:2rem auto">
<h2 id="s">Loading</h2><button onclick="send('stop')">STOP</button> <button onclick="send('resume')">Resume</button><pre id="l"></pre>
<script>
async function load(){const d=await (await fetch('/status')).json();s.textContent=d.halted?'Stopped':d.dry?'Running (DRY RUN, nothing is sent)':'Running (Alpaca paper)';l.textContent=d.log.map(x=>x.at+'  '+x.msg).join('\\n')}
async function send(a){const r=await fetch('/'+a,{method:'POST',headers:{'x-bot':'1'}});if(!r.ok)alert('Failed: check open orders in Alpaca');load()}
load();setInterval(load,3000)
</script>`;
  return http.createServer(async (req, res) => {
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return res.writeHead(403).end();
    if (req.method === 'GET' && req.url === '/') return res.writeHead(200, { 'Content-Type': 'text/html' }).end(page);
    if (req.method === 'GET' && req.url === '/status') return res.end(JSON.stringify({ dry: bot.dry, halted: bot.state.halted, log: bot.state.log }));
    if (req.method === 'POST' && req.headers['x-bot'] === '1' && ['/stop', '/resume'].includes(req.url)) {
      try { await bot[req.url.slice(1)](); return res.end(); } catch { return res.writeHead(502).end(); }
    }
    res.writeHead(404).end();
  });
}

module.exports = { config, createBot, webhookServer };

if (require.main === module) {
  const c = config(process.env), bot = createBot(c);
  webhookServer(c, bot).listen(3000, '127.0.0.1');
  adminServer(bot, 3001).listen(3001, '127.0.0.1', () => console.log('Dashboard: http://localhost:3001'));
}
