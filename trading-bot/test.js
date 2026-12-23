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
});
