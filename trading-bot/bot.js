// TradingView -> Alpaca PAPER bot. Node 22+, no dependencies.
const http = require('node:http');
const fs = require('node:fs');
const crypto = require('node:crypto');
const { createDryBroker } = require('./dryrun');

const BASE = 'https://paper-api.alpaca.markets'; // paper only, on purpose

function config(env) {
  const c = {
    dca: [], drop: 3, max: 4, tp: 5, sl: 10,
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

  async function trade({ id, symbol, action, time, price }, fromDca) {
    if (dry) dry.setPrice(symbol, price);
    symbol = String(symbol || '').toUpperCase();
    action = String(action || '').toLowerCase();
    if (!id || !['buy', 'sell'].includes(action)) return note('Rejected: bad alert');
    if (state.halted) return note(`Blocked ${action} ${symbol}: bot is stopped`);
    if (!c.symbols.includes(symbol)) return note(`Rejected: ${symbol} is not in SYMBOLS`);
    if (!fromDca && action === 'buy' && (c.dca || []).includes(symbol)) return note(`Ignored buy signal: ${symbol} is run by DCA`);
    if (state.seen.includes(id)) return note(`Ignored repeat ${id}`);
    if (!(Math.abs(now() - Date.parse(time)) < 60000)) return note(`Rejected: stale or missing time (${symbol})`);
    state.seen = [...state.seen, id].slice(-500); save();
    if (!(await api('/v2/clock')).is_open) return note(`Skipped ${action} ${symbol}: market closed`);
    const position = await api('/v2/positions/' + symbol);

    if (action === 'sell') {
      await cancelOpen(o => o.symbol === symbol);
      if (!position) return note(`Nothing to sell: ${symbol}`);
      await api('/v2/positions/' + symbol, 'DELETE');
      delete (state.dca || {})[symbol];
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

  // DCA: called with each new price. Dry run only for now.
  async function step(symbol, price, quiet) {
    if (!c.dry || !(c.dca || []).includes(symbol)) return note(`${symbol} is not a DCA stock`);
    if (!(price > 0)) return note('Rejected: bad price');
    dry.setPrice(symbol, price);
    state.dca = state.dca || {};
    const d = state.dca[symbol];
    if (state.halted) return note(`No action on ${symbol}: bot is stopped`);
    if (d && d.paused) return note(`${symbol} is paused after a stop-loss. Press Resume to restart`);
    const send = (action) => trade({ id: 'dca-' + crypto.randomUUID(), symbol, action, price, time: new Date(now()).toISOString() }, true);
    const avg = d && d.cost / d.shares;
    if (d && (price >= avg * (1 + c.tp / 100) || price <= avg * (1 - c.sl / 100))) {
      const lost = price < avg;
      const msg = await send('sell');
      if (msg.includes('SELL all')) {
        if (lost) state.dca[symbol] = { paused: true };
        note(`${symbol}: ${lost ? 'stop-loss hit, paused' : 'profit target hit'}`);
      }
      return;
    }
    if (d && (d.buys >= c.max || price > d.last * (1 - c.drop / 100))) return quiet || note(`${symbol} at ${price}: holding`);
    if (!d && await api('/v2/positions/' + symbol)) return note(`${symbol}: sell the existing position before DCA starts`);
    if ((await send('buy')).includes('BUY $')) {
      const n = d || { buys: 0, cost: 0, shares: 0 };
      state.dca[symbol] = { buys: n.buys + 1, cost: n.cost + c.order, shares: n.shares + c.order / price, last: price };
      save();
    }
  }
  const tick = (symbol, price, quiet) => (queue = queue.then(() => step(symbol, price, quiet)).catch(e => note('Error: ' + e.message)));

  async function stop() {
    state.halted = true; note('STOPPED');
    await cancelOpen(o => o.side === 'buy');
  }
  const resume = () => {
    state.halted = false;
    for (const [k, d] of Object.entries(state.dca || {})) if (d.paused) delete state.dca[k];
    note('Resumed');
  };
  const apply = () => { if (dry) dry.anytime = !!c.anytime; };
  apply();
  async function summary() {
    try {
      const [positions, a] = await Promise.all([api('/v2/positions'), api('/v2/account')]);
      return { positions, pnl: Number(a.equity) - Number(a.last_equity) };
    } catch { return { positions: [], pnl: null }; }
  }
  const history = () => (dry ? dry.history() : []);
  return { history, handle, tick, stop, resume, state, apply, summary, dry: c.dry };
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
function applySettings(c, x) {
  const symbols = String(x.symbols || '').split(',').map(v => v.trim().toUpperCase()).filter(Boolean);
  if (!symbols.length || ![x.order, x.cap, x.loss].every(n => Number(n) > 0)) throw new Error('Enter stocks and positive dollar amounts');
  const dca = String(x.dca || '').split(',').map(v => v.trim().toUpperCase()).filter(Boolean);
  if (dca.some(v => !symbols.includes(v))) throw new Error('DCA stocks must also be in Stocks');
  for (const k of ['drop', 'max', 'tp', 'sl']) if (x[k] !== undefined) {
    if (!(Number(x[k]) > 0)) throw new Error('DCA numbers must be positive');
    c[k] = Number(x[k]);
  }
  Object.assign(c, { dca, symbols, order: Number(x.order), cap: Number(x.cap), loss: Number(x.loss), anytime: !!x.anytime });
}

function adminServer(c, bot, port, settingsFile = 'settings.json') {
  return http.createServer(async (req, res) => {
    const reply = (code, body = '', type = 'text/plain') => res.writeHead(code, { 'Content-Type': type + '; charset=utf-8' }).end(body);
    if (![`localhost:${port}`, `127.0.0.1:${port}`].includes(req.headers.host)) return reply(403);
    try {
      if (req.method === 'GET' && req.url === '/') return reply(200, fs.readFileSync(__dirname + '/ui.html'), 'text/html');
      if (req.method === 'GET' && req.url === '/status') {
        const { symbols, order, cap, loss, anytime } = c;
        return reply(200, JSON.stringify({ history: bot.history(), dry: bot.dry, halted: bot.state.halted, log: bot.state.log, ...(await bot.summary()),
          cycles: bot.state.dca || {},
          settings: { symbols, order, cap, loss, anytime: !!anytime, dca: c.dca || [], drop: c.drop, max: c.max, tp: c.tp, sl: c.sl } }), 'application/json');
      }
      if (req.method !== 'POST' || req.headers['x-bot'] !== '1') return reply(404);
      let body = '';
      for await (const d of req) { body += d; if (body.length > 4096) return reply(413); }
      const x = JSON.parse(body || '{}');
      if (req.url === '/stop') await bot.stop();
      else if (req.url === '/resume') bot.resume();
      else if (req.url === '/test') {
        if (!bot.dry) return reply(400, 'Test signals work only in dry run');
        await bot.handle({ ...x, id: 'test-' + crypto.randomUUID(), time: new Date().toISOString() });
      } else if (req.url === '/price') {
        if (!bot.dry) return reply(400, 'Send price works only in dry run');
        await bot.tick(String(x.symbol || '').toUpperCase(), Number(x.price));
      } else if (req.url === '/settings') {
        const next = { ...c };
        applySettings(next, x);
        const held = (await bot.summary()).positions.find(p => !next.symbols.includes(p.symbol));
        if (held && c.symbols.includes(held.symbol)) return reply(400, `Sell ${held.symbol} before removing it`);
        const moved = Object.keys(bot.state.dca || {}).find(k => bot.state.dca[k].buys && (c.dca || []).includes(k) !== next.dca.includes(k));
        if (moved) return reply(400, `Sell ${moved} before changing its DCA setting`);
        applySettings(c, x); bot.apply();
        fs.writeFileSync(settingsFile, JSON.stringify(x));
      } else return reply(404);
      reply(200);
    } catch (e) { reply(400, e.message); }
  });
}

module.exports = { config, createBot, webhookServer, adminServer };

if (require.main === module) {
  const c = config(process.env);
  if (fs.existsSync('settings.json')) applySettings(c, JSON.parse(fs.readFileSync('settings.json', 'utf8')));
  const bot = createBot(c);
  require('./prices').startPrices(c, bot);
  webhookServer(c, bot).listen(3000, '127.0.0.1');
  adminServer(c, bot, 3001).listen(3001, '127.0.0.1', () => console.log('Dashboard: http://localhost:3001'));
}
