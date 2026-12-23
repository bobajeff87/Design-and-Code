// Pretend broker: same calls as the real one, nothing is sent anywhere.
const fs = require('node:fs');

function marketOpen(ms) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/New_York', weekday: 'short', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(ms).map(x => [x.type, x.value]));
  const t = p.hour * 60 + Number(p.minute);
  return !['Sat', 'Sun'].includes(p.weekday) && t >= 570 && t < 960; // holidays not checked
}

function createDryBroker({ file = 'dry-positions.json', now = Date.now } = {}) {
  const s = fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : { pos: {}, day: '', realized: 0 };
  const save = () => fs.writeFileSync(file, JSON.stringify(s));
  const today = () => new Date(now()).toLocaleDateString('en-CA', { timeZone: 'America/New_York' });
  const roll = () => { if (s.day !== today()) { s.day = today(); s.realized = 0; } };
  const price = {}, api = {};
  const value = (p, sym) => p.shares * (price[sym] || p.cost / p.shares);
  const reply = (body, status = 200) => ({ ok: status < 300, status, json: async () => body, text: async () => JSON.stringify(body) });

  async function fetchFn(url, o) {
    const path = new URL(url).pathname, sym = path.split('/')[3];
    roll();
    if (path === '/v2/clock') return reply({ is_open: api.anytime || marketOpen(now()) });
    if (path === '/v2/positions') return reply(Object.entries(s.pos).map(([k, p]) => ({ symbol: k, market_value: value(p, k) })));
    if (path === '/v2/account') {
      const open = Object.entries(s.pos).reduce((n, [k, p]) => n + value(p, k) - p.cost, 0);
      return reply({ equity: s.realized + open, last_equity: 0 });
    }
    if (path.startsWith('/v2/positions/')) {
      const p = s.pos[sym];
      if (!p) return reply(null, 404);
      if (o.method === 'DELETE') { const sold = value(p, sym);
        s.history = [{ at: new Date(now()).toISOString(), symbol: sym, shares: p.shares, buy: p.cost / p.shares, sell: sold / p.shares, profit: sold - p.cost }, ...(s.history || [])].slice(0, 500);
        s.realized += sold - p.cost; delete s.pos[sym]; save(); return reply({}); }
      return reply({ market_value: value(p, sym) });
    }
    if (o.method === 'POST') {
      const { symbol, notional } = JSON.parse(o.body);
      if (!price[symbol]) return reply('dry run needs "price" in the alert', 422);
      const p = s.pos[symbol] || (s.pos[symbol] = { shares: 0, cost: 0 });
      p.shares += notional / price[symbol]; p.cost += Number(notional); save();
    }
    return reply([]);
  }
  const setPrice = (sym, n) => { if (Number(n) > 0) price[String(sym).toUpperCase()] = Number(n); };
  Object.assign(api, { history: () => s.history || [], fetchFn, setPrice, positions: s.pos, anytime: false });
  return api;
}
module.exports = { createDryBroker, marketOpen };
