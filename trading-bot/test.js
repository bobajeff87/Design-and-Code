const test = require('node:test');
const assert = require('node:assert');
const { createBot, webhookServer } = require('./bot');
const c = { key: 'k', secret: 's', pass: 'x'.repeat(20), symbols: ['AAPL'], order: 100, cap: 250, loss: 50 };

function setup({ equity = 1000, held = 0, open = true } = {}) {
  const posts = [];
  const fetchFn = async (url, o) => {
    if (o.method === 'POST') posts.push(JSON.parse(o.body));
    const body = url.includes('clock') ? { is_open: open }
      : url.includes('account') ? { equity, last_equity: 1000 }
      : url.includes('positions') ? { market_value: held }
      : url.includes('status=open') ? [] : {};
    return { ok: true, status: 200, json: async () => body };
  };
  const file = require('node:os').tmpdir() + '/s' + Math.random() + '.json';
  return { bot: createBot(c, { fetchFn, file }), posts };
}
const alert = (x = {}) => ({ id: 'a1', symbol: 'AAPL', action: 'buy', time: new Date().toISOString(), ...x });

test('buys once, ignores repeat', async () => {
  const { bot, posts } = setup();
  await bot.handle(alert()); await bot.handle(alert());
  assert.equal(posts.length, 1);
});
for (const [name, opts, extra] of [
  ['cap', { held: 200 }], ['loss limit', { equity: 940 }], ['closed market', { open: false }],
  ['unknown symbol', {}, { symbol: 'TSLA' }], ['stale alert', {}, { time: '2020-01-01T00:00:00Z' }],
]) test('blocks: ' + name, async () => {
  const { bot, posts } = setup(opts);
  await bot.handle(alert(extra));
  assert.equal(posts.length, 0);
});
test('stop blocks buys', async () => {
  const { bot, posts } = setup();
  await bot.stop(); await bot.handle(alert());
  assert.equal(posts.length, 0);
});
test('webhook rejects wrong passphrase', async () => {
  const server = webhookServer(c, setup().bot).listen(0);
  const r = await fetch(`http://localhost:${server.address().port}/webhook`, { method: 'POST', body: '{"passphrase":"no"}' });
  assert.equal(r.status, 401);
  server.close();
});

test('dry run tracks a buy and sell without a broker', async () => {
  const { createDryBroker } = require('./dryrun');
  const now = () => Date.parse('2026-12-23T15:00:00Z'); // Wednesday, market open
  const tmp = () => require('node:os').tmpdir() + '/d' + Math.random() + '.json';
  const dry = createDryBroker({ file: tmp(), now });
  const bot = createBot({ ...c, dry: true }, { file: tmp(), now, dry });
  const time = new Date(now()).toISOString();
  await bot.handle(alert({ time, price: 200 }));
  assert.equal(dry.positions.AAPL.shares, 0.5);
  await bot.handle(alert({ id: 'a2', action: 'sell', time, price: 210 }));
  assert.equal(dry.positions.AAPL, undefined);
  assert.equal(dry.history()[0].profit, 5);
});

test('dashboard: test buy shows a position', async () => {
  const { adminServer } = require('./bot');
  const tmp = () => require('node:os').tmpdir() + '/u' + Math.random() + '.json';
  const cfg = { ...c, dry: true, anytime: true };
  const { createDryBroker } = require('./dryrun');
  const bot = createBot(cfg, { file: tmp(), dry: createDryBroker({ file: tmp() }) });
  const server = adminServer(cfg, bot, 3999, tmp()).listen(3999);
  const post = (p, b) => fetch('http://localhost:3999' + p, { method: 'POST', headers: { 'x-bot': '1' }, body: JSON.stringify(b) });
  assert.equal((await post('/test', { symbol: 'AAPL', action: 'buy', price: 200 })).status, 200);
  const status = await (await fetch('http://localhost:3999/status')).json();
  assert.equal(status.positions[0].market_value, 100);
  assert.equal((await post('/settings', { symbols: 'MSFT', order: 1, cap: 1, loss: 1 })).status, 400);
  server.close();
});

test('DCA buys on drops, takes profit, pauses after stop-loss', async () => {
  const { createDryBroker } = require('./dryrun');
  const tmp = () => require('node:os').tmpdir() + '/c' + Math.random() + '.json';
  const dry = createDryBroker({ file: tmp() });
  const cfg = { ...c, dry: true, anytime: true, cap: 500, loss: 1000, dca: ['AAPL'], drop: 3, max: 4, tp: 5, sl: 10 };
  const bot = createBot(cfg, { file: tmp(), dry });
  await bot.tick('AAPL', 200); await bot.tick('AAPL', 199); await bot.tick('AAPL', 193);
  assert.equal(bot.state.dca.AAPL.buys, 2);
  await bot.tick('AAPL', 210);
  assert.equal(dry.positions.AAPL, undefined);
  await bot.tick('AAPL', 200); await bot.tick('AAPL', 170);
  assert.equal(bot.state.dca.AAPL.paused, true);
  await bot.tick('AAPL', 170);
  assert.equal(dry.positions.AAPL, undefined);
});

test('automatic prices feed DCA, old prices are skipped', async () => {
  const { pollOnce } = require('./prices');
  const now = () => Date.parse('2026-12-23T15:00:00Z');
  const ticks = [];
  const bot = { state: {}, tick: async (s, p) => ticks.push([s, p]) };
  const fetchFn = async () => ({ ok: true, json: async () => ({ trades: {
    AAPL: { p: 200, t: new Date(now()).toISOString() }, MSFT: { p: 1, t: '2026-12-22T15:00:00Z' } } }) });
  await pollOnce({ ...c, dca: ['AAPL', 'MSFT'] }, bot, { fetchFn, now });
  assert.deepEqual(ticks, [['AAPL', 200]]);
});
