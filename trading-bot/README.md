# TradingView paper trading bot (step 1)

## Run it
1. Install Node 22 or newer.
2. Copy `.env.example` to `.env` and fill it in. Never share this file.
3. `node --test test.js`
4. `node --env-file=.env bot.js`, then open http://localhost:3001

## Connect TradingView
1. Start a tunnel to port 3000 only (for example `cloudflared tunnel --url http://localhost:3000`). Never expose 3001.
2. In the alert, set the webhook URL to `https://YOUR-TUNNEL/webhook`.
3. Set the message to (change "buy" to "sell" for sell alerts):

```
{"passphrase":"YOUR PHRASE","id":"{{ticker}}-buy-{{timenow}}","symbol":"{{ticker}}","action":"buy","time":"{{timenow}}","price":"{{close}}"}
```

## Behavior
- Buy: spends ORDER_DOLLARS. Sell: closes the whole position. No short selling.
- Alerts outside market hours or over 60 seconds old are dropped.
- The daily loss limit blocks new buys. It does not sell anything.
- STOP blocks all alerts and cancels open buys. It does not sell positions.

## Dry run (on by default)
- No broker keys needed. Nothing is sent to Webull or Alpaca.
- Alerts must include "price". Fills are pretend, at that price, with no fees or slippage.
- The loss limit counts today's pretend sales plus open gain or loss at the last alert price.
- Market holidays are not checked.
- DRY_RUN=false uses Alpaca paper. Webull is not connected yet.
