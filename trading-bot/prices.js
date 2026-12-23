// Automatic prices for DCA stocks from Alpaca's free (IEX) feed. Dry run only.
const { marketOpen } = require('./dryrun');

async function pollOnce(c, bot, { fetchFn = fetch, now = Date.now } = {}) {
  const dca = bot.state.dca || {};
  const symbols = (c.dca || []).filter(s => !dca[s]?.paused);
  if (bot.state.halted || !symbols.length || !marketOpen(now())) return;
  const r = await fetchFn(`https://data.alpaca.markets/v2/stocks/trades/latest?feed=iex&symbols=${symbols.join(',')}`, {
    headers: { 'APCA-API-KEY-ID': c.key, 'APCA-API-SECRET-KEY': c.secret }, signal: AbortSignal.timeout(10000),
  });
  if (!r.ok) throw new Error(`price feed error ${r.status}, check your Alpaca keys`);
  for (const [symbol, t] of Object.entries((await r.json()).trades || {}))
    if (now() - Date.parse(t.t) < 300000) await bot.tick(symbol, t.p, true); // skip old prices
}

function startPrices(c, bot) {
  if (!c.dry || !c.key || !c.secret || c.key.startsWith('your_')) return console.log('Automatic prices are off');
  console.log('Automatic prices are on (every 15 seconds in market hours)');
  let last = '';
  const run = async () => {
    try { await pollOnce(c, bot); last = ''; }
    catch (e) { if (e.message !== last) console.log((last = e.message)); }
    setTimeout(run, 15000);
  };
  run();
}
module.exports = { pollOnce, startPrices };
