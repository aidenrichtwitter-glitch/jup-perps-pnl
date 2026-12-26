# Jupiter Perps PnL Checker (unofficial)

**Live:** https://aidenrichtwitter-glitch.github.io/jup-perps-pnl/

Paste any Solana wallet and see its realized [Jupiter Perpetuals](https://jup.ag/perps) PnL for
24h / 7d / 30d / 90d / all-time or a custom date range, plus open positions with unrealized PnL,
a per-market breakdown, win rate, fees, liquidations, volume, a cumulative PnL chart, every closed
trade with Solscan links, and CSV export. Share a result with `?a=<wallet>[,<wallet2>]&r=30d`.

Not affiliated with Jupiter. Read-only: it never asks for a wallet connection, signature or key.

## How it works

A static site (plain HTML + ES modules, no build step, no server, no dependencies). Everything runs
in the visitor's browser.

| Data | Source |
|---|---|
| Fill history (default) | Jupiter's public perps API `perps-api.jup.ag/v1/trades` (CORS-open, no key, full history, 1000 fills per request) |
| Open positions / unrealized PnL | `perps-api.jup.ag/v1/positions` |
| On-chain mode / "Verify on-chain" | Solana RPC: derives the wallet's 9 possible position accounts (PDAs), lists their transactions and decodes Jupiter Perpetuals Anchor CPI events (`IncreasePositionEvent`, `DecreasePositionEvent`, `InstantIncrease/DecreasePositionEvent`, `LiquidateFullPositionEvent`) |

### PnL definition

Realized PnL for a range = gross PnL of every close, partial close and liquidation in the range −
every fee charged in the range (open, close, price impact, borrow, liquidation). Over a closed
position this equals collateral returned − collateral deposited.

### RPC

Browsers can't use `api.mainnet-beta.solana.com` (it returns 403 to browser origins). The keyless
fallback is `solana-rpc.publicnode.com`, which only keeps recent history. For full on-chain history,
paste your own RPC URL (e.g. a free Helius key) in Settings; it is stored only in your browser's
localStorage. Decoded transactions are cached in IndexedDB.

## Development

```
npm test               # decoder, PDA and PnL unit tests on recorded mainnet fixtures
python3 -m http.server # then open http://localhost:8000
```

## Related tools & docs

- [OpenGrid](https://opengrid.us) — non-custodial automated grid trading; Solana is live via Jupiter.
- [Free Solana Paper Leverage](https://opengrid.us/paper-leverage) — practice perps-style leverage on Solana devnet, reverse-engineered from Jupiter Perps.
- [Jupiter Perps paper trading vs live perps](https://docs.opengrid.us/articles/103-jupiter-perps-paper-trading-vs-live-perps-guide.html)
- [Perps liquidation calculator](https://docs.opengrid.us/tools/perps-liquidation-calculator.html)
- [Grid and perps formula cheat sheet](https://docs.opengrid.us/tools/grid-and-perps-formula-cheat-sheet.html)

Built by [OpenGrid](https://opengrid.us). MIT licensed.


## Related OpenGrid Open-Source Tools

- [solana-paper-trading-mcp](https://github.com/aidenrichtwitter-glitch/solana-paper-trading-mcp) — free Solana paper trading for AI agents over MCP: paper grid bot + Jupiter Perps devnet paper leverage.
- [solana-jupiter-grid-bot](https://github.com/aidenrichtwitter-glitch/solana-jupiter-grid-bot) — paper-by-default Solana Jupiter grid trading bot starter with an offline grid spacing, break-even and fee calculator.
- [jupiter-perps-paper-trading](https://github.com/aidenrichtwitter-glitch/jupiter-perps-paper-trading) — Jupiter Perps devnet paper leverage toolkit with an offline liquidation, margin, borrow and PnL calculator.
