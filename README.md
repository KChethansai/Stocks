# MarketForge — Paper Trading Simulator

A full-stack MERN paper trading simulator that lets users practice stock trading with **$100,000 in virtual money** using real-time market data powered by Yahoo Finance — plus ML-powered price predictions, automated trading jobs, and price alerts. Built with Express 5, MongoDB, React 19, and Zustand.

---

## Features

- **Real-Time Stock Data** — 30 major US stocks synced via `yahoo-finance2` across Technology, Healthcare, Finance, Energy, and more
- **Calibrated ML Forecasts (V3.1)** — 1–5 trading-session ONNX direction + split-conformal 80% quantile price interval pipeline (`v3-calibrated-20261127-01`) with recent-window logit calibration, warm-cache inference, and pure-JS fallback (`Backend/ml/`)
- **Accuracy & Drift Monitoring** — ET-scheduled resolution (`ACCURACY_RESOLVE_CRON`), ECE calibration, horizon/source filters (`/accuracy`), and automated drift protection (`MODEL_DRIFT_GUARD`)
- **Automated Paper Trading** — Cron strategies (`AUTOMATION_INTERVAL_CRON`) guarded fail-closed on `alphaVerified=false` (`ALPHA_UNVERIFIED`) so calibrated uncertainty alerts can notify without unverified autonomous trades
- **Grounded AI Copilot** — Read-only right-hand slide-over assistant (`/chat-api`, `ChatDrawer`) grounded in live quotes, holdings, ML forecasts/conformal intervals, and Yahoo headlines, supporting `gemini-4-hydrogen`, OpenAI-compatible providers (`deepseek-flash`), or deterministic tool-only fallback when `LLM_API_KEY` is unset
- **Price Alerts** — Get notified when a symbol crosses a target price
- **Portfolio Tracking** — Holdings, average cost, P&L, and portfolio value with a real equity curve
- **Transaction History** — Full log of every buy/sell with CSV export
- **Market Analytics** — Interactive terminal-style charts, market cap summary, top gainers & losers
- **Watchlist** — Save and track stocks of interest
- **User Auth** — JWT cookie-based authentication + Google OAuth 2.0 sign-in
- **Profile Management** — Update username, password, and profile picture (Cloudinary)
- **Security** — Helmet, rate limiting, CORS allowlist + origin guard, HTTP-only cookies, magic-byte upload validation, noSQL-injection payload rejection

---

## Tech Stack

### Backend
| Package | Purpose |
|---|---|
| Express 5 | HTTP server & routing |
| Mongoose 9 | MongoDB ODM |
| `yahoo-finance2` | Live stock price data |
| `jsonwebtoken` | JWT auth |
| `bcryptjs` | Password hashing |
| `google-auth-library` | Google OAuth token verification |
| `cloudinary` + `multer` | Profile image uploads |
| `node-cron` | Automation jobs & accuracy resolution |
| `helmet` | HTTP security headers |
| `express-rate-limit` | API rate limiting |
| `compression` | Response compression |

### Frontend
| Package | Purpose |
|---|---|
| React 19 | UI framework |
| React Router 7 | Client-side routing |
| Zustand 5 | Global state management |
| Tailwind CSS 4 | Styling |
| `react-hook-form` | Form handling |
| `react-hot-toast` | Notifications |
| `@react-oauth/google` | Google sign-in button |
| Vite 8 | Build tool |

---

## Project Structure

```
Stocks/
├── Backend/
│   ├── APIs/
│   │   ├── UserAPI.js          # Auth, profile, watchlist routes
│   │   ├── StockAPI.js         # Stock listing, sync & OHLC history
│   │   ├── TradeAPI.js         # Buy/sell, portfolio, transactions
│   │   ├── MarketAPI.js        # Market summary, gainers & losers
│   │   ├── MlAPI.js            # Predictions, automation, alerts, accuracy
│   │   ├── PriceAlertAPI.js    # Price threshold alert rules
│   │   └── ChatAPI.js          # Grounded Copilot messaging & sessions
│   ├── config/
│   │   ├── cache.js            # Bounded LRU TTL cache
│   │   ├── cloudinary.js       # Cloudinary setup
│   │   ├── env.js              # Environment variable validation
│   │   ├── multer.js           # File upload config
│   │   └── security.js         # Helmet, rate limits, origin guard
│   ├── controllers/
│   │   └── googleAuthController.js
│   ├── middlewares/
│   │   └── verifyToken.js      # JWT HOF middleware
│   ├── ml/
│   │   ├── features.js         # V1 technical features
│   │   ├── featuresV3.js       # V3 28-35 parity-locked features
│   │   ├── predictor.js        # Manifest-driven predictor + JS fallback
│   │   ├── trainedPredictor.js # V1 ONNX model loader
│   │   ├── trainedPredictorV3.js # V3 calibrated + conformal ONNX loader
│   │   ├── modelRelease.js     # SHA-256 release fetch/verify/install/rollback
│   │   ├── accuracyResolver.js # Cron resolution + rolling drift monitor
│   │   ├── automationJob.js    # Guarded scheduled paper-trading & cache warmup
│   │   ├── history.js          # Budgeted OHLCV history & split guard
│   │   ├── releases/           # Committed manifests + active.json pointer
│   │   └── python/             # Walk-forward V3.1 calibration, ablation & ONNX export
│   ├── models/
│   │   ├── UserModel.js
│   │   ├── StockModel.js
│   │   ├── PortfolioModel.js
│   │   ├── OrderModel.js
│   │   ├── TransactionModel.js
│   │   ├── HistoryModel.js
│   │   ├── AlertModel.js
│   │   ├── PriceAlertModel.js
│   │   ├── AutomationRuleModel.js
│   │   ├── ChatSessionModel.js
│   │   └── PredictionLogModel.js
│   ├── services/
│   │   ├── chatTools.js        # Read-only Copilot tools & <untrusted_news_data> wrapping
│   │   ├── llmClient.js        # gemini-4-hydrogen & openai-compatible fetch adapter
│   │   ├── chatService.js      # Copilot orchestrator + deterministic fallback
│   │   ├── chatBudget.js       # Daily quota & single-concurrency guard
│   │   └── tradeService.js     # Atomic buy/sell engine
│   ├── server.js
│   ├── package.json
│   └── .env.example
└── Frontend/
    ├── src/
    │   ├── components/
    │   │   ├── ml/             # Accuracy panel, prediction widgets
    │   │   ├── ui/             # Button, BuyButton, Stepper, Select…
    │   │   ├── layout/         # Sidebar, header, root layout
    │   │   ├── magicui/ kokonutui/ reactbits/ 3d/   # Motion kit components
    │   │   └── *.jsx           # Pages & feature components
    │   ├── store/
    │   │   ├── authStore.js    # Auth & user state (Zustand)
    │   │   └── tradeStore.js   # Portfolio & trading state (Zustand)
    │   ├── utils/
    │   │   ├── csvExport.js    # Transaction CSV download
    │   │   └── marketAnalytics.js
    │   └── App.jsx             # Router config with lazy loading
    ├── package.json
    └── .env.example
```

---

## Getting Started

### Prerequisites

- Node.js 22 LTS (Vite 8 requires Node ≥ 20.19; `node --version` to check)
- MongoDB Atlas account on a replica set (paper-trade fills use multi-document transactions)
- Cloudinary account (avatar uploads; the app runs without it, uploads return 503)
- Google OAuth 2.0 Client ID (for Google sign-in; optional — the button hides gracefully without it)
- Python 3.11+ only if you retrain ML models (`Backend/ml/python`)

### 1. Clone the Repository

```bash
git clone https://github.com/KChethansai/Stocks.git
cd Stocks
```

### 2. Backend Setup

```bash
cd Backend
npm install
```

Create a `.env` file from the example:

```bash
cp .env.example .env
```

Fill in your values:

```env
DB_URL=mongodb+srv://<user>:<password>@cluster.mongodb.net/marketforge?retryWrites=true&w=majority
PORT=4000
SECRET_KEY=your_jwt_secret_key
CLIENT_URL=http://localhost:5173
CLIENT_URLS=http://localhost:5173,https://your-frontend.vercel.app
NODE_ENV=development
CLOUDINARY_CLOUD_NAME=your_cloud_name
CLOUDINARY_API_KEY=your_api_key
CLOUDINARY_API_SECRET=your_api_secret
GOOGLE_CLIENT_ID=your_google_oauth_client_id
```

Start the backend:

```bash
# Development (with file watching)
npm run dev

# Production
npm start
```

### 3. Frontend Setup

```bash
cd ../Frontend
npm install
```

Create a `.env` file:

```bash
cp .env.example .env
```

```env
VITE_API_URL=http://localhost:4000
VITE_GOOGLE_CLIENT_ID=
```

Start the frontend:

```bash
npm run dev
```

The app will be available at `http://localhost:5173`.

### 4. Quality Gates (run before any release)

```bash
cd Frontend
npm run lint            # 0 errors required
npm run tokens:check    # design-token gate (JSX + CSS), must print clean
npm run test:unit       # history-cache policy unit tests (node --test)
npm run build && npm run preview
cd ../Backend
npm test                # heuristic selfcheck + V1 JS/Python parity
npm run test:phase16    # release verification, V3.1 ONNX contracts, automation guards
npm run test:unit       # backend unit + ChatAPI security suites (node --test)
node ml/modelRelease.js verify   # verifies active release (v3-calibrated-20261127-01)
node scripts/verifyPhase0.js     # DB transaction & idempotency gates (test DB only)
# One-shot isolated DB + headless Chromium verification helper:
# ./scripts/verify-live.sh "<TEST_DB_URL>"
```

### 5. Tests — Regression vs Live-Provider

| Command | What it proves | Network / DB |
|---|---|---|
| `Backend: npm run test:unit` | Timestamp normalization, seed-guard refusals, seed failure branches (stubbed provider — deterministic) | Offline, no DB |
| `Backend: node scripts/verifyPhase0.js` | Trading safeguards on an isolated DB (idempotency, quote gating, reconciliation) | Needs `DB_URL`; see warning |
| `Frontend: npm run e2e` (= `sh scripts/e2e.sh --project=chromium-desktop`) | Full browser regression, serialized with `flock` — never run bare `npx playwright test` concurrently (concurrent runs corrupt artifacts and caused the Oct 2026 trace flakes) | Needs test backend + dev server below |
| Live-provider smoke | Seed + suite against real Yahoo data | Test DB only |

> ⚠️ `verifyPhase0` derives an isolated `phase0test_*` database on the **same
> cluster** as `DB_URL` and **drops it** when done (drop scope is asserted
> before deletion). Point `DB_URL` at a test cluster first — never run it
> against the production connection string.

### 6. Isolated Test Database (never production)

All browser tests run against a throwaway database. The seed script refuses
anything that does not look isolated, refuses the application's own `DB_URL`
database, and never fabricates prices (unreachable symbols are marked
`source:'seed'`/`stale:true`, never written as Yahoo data):

```bash
# 1. Seed verified quotes + history from live Yahoo (exit 2 = some symbols marked stale)
cd Backend
PWTEST_DB_URL=<isolated mongo url with "test" in the db name> node scripts/seedPwTest.js

# 2. Backend on the isolated DB (from the Backend directory)
DB_URL="<same isolated url>" PORT=4101 AUTH_RATE_LIMIT_MAX=1000 node server.js

# 3. Frontend against it (from the Frontend directory, second terminal).
# Blank VITE_GOOGLE_CLIENT_ID for hermetic runs: a real ID loads Google's
# third-party GSI script, which races form clicks on Firefox in sandboxes.
VITE_API_URL=http://localhost:4101 VITE_GOOGLE_CLIENT_ID= npx vite --port 5173

# 4. Suite (from the Frontend directory, third terminal)
npm run e2e
```

Test credentials are generated per run (`*-<timestamp>@example.com`); no
real credentials or database URLs belong in logs or committed artifacts.

---

## API Routes

### User (`/user-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/register` | — | Register with optional profile image |
| POST | `/login` | — | Login, sets JWT cookie |
| POST | `/logout` | — | Clears auth cookie |
| GET | `/profile` | ✅ | Get current user profile |
| PUT | `/profile` | ✅ | Update username / profile image |
| PUT | `/password` | ✅ | Change password |
| GET | `/watchlist` | ✅ | Get watchlist symbols |
| POST | `/watchlist` | ✅ | Add symbol to watchlist |
| DELETE | `/watchlist/:symbol` | ✅ | Remove symbol from watchlist |

### Stock (`/stock-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/stocks` | ✅ | List all 30 tracked stocks |
| GET | `/stocks/:symbol` | ✅ | Single stock details |
| GET | `/history/:symbol?interval=1d\|60m` | — | OHLC candles (24h / 15m cache) |
| POST | `/stocks/seed` | ✅ | Manual Yahoo sync (throttled to 5 min) |
| POST | `/quote/:symbol/refresh` | ✅ | Force-sync ONE symbol now (30 s per-user throttle); persists the verified row so a blocked ticket can retry with the same order key. Failures leave the stored row untouched and return 502 with a recoverable message |

### Quote freshness & execution policy (paper trading)
- A new fill requires Yahoo provenance, the exact requested symbol, a finite positive price, explicit provider `REGULAR` market state, and valid nonfuture provider and verification timestamps no older than five minutes. Unknown or closed states and stale/unverified quotes remain blocked; legacy rows need a successful refresh.
- Provider time identifies the price observation; verification time identifies the fetch. Previous-session closes remain available for display but are not executable intraday quotes. No exchange calendar is inferred. A completed idempotent order still replays its original receipt even after its quote expires.
- `GET /stocks` triggers only a background full-universe sync (≥5 min cadence, 60 s read cache); the ticket-level `POST /quote/:symbol/refresh` is the synchronous recovery path. Symbol, quantity, and the draft's idempotency key survive refresh — retries cannot duplicate a fill.

### Trade (`/trade-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/buy` | ✅ | Buy shares (atomic transaction) |
| POST | `/sell` | ✅ | Sell shares (atomic transaction) |
| GET | `/portfolio` | ✅ | Holdings with live P&L |
| GET | `/performance` | ✅ | Portfolio equity curve |
| GET | `/transactions` | ✅ | Full trade history |
| GET | `/orders` | ✅ | Order history |

### ML (`/ml-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/model-status` | — | Active release schema, `alphaVerified`, per-horizon load state |
| GET | `/predict/:symbol` | — | Calibrated direction, conformal 80% price band, `signalStrength`, provenance |
| GET | `/predict` | — | Predictions for multiple symbols |
| GET | `/automation` | ✅ | List automation rules |
| POST | `/automation` | ✅ | Create/upsert an automation rule |
| PATCH | `/automation/:symbol` | ✅ | Update an automation rule (`enabled`, `horizonDays`, sizing) |
| DELETE | `/automation/:symbol` | ✅ | Remove an automation rule |
| GET | `/alerts` | ✅ | List price alerts (unread by default, `?includeRead=true`) |
| PATCH | `/alerts/:id/read` | ✅ | Mark an alert as read |
| GET | `/accuracy/:symbol?limit=` | ✅ | Prediction accuracy for a symbol (supports `?horizon=&provenance=`) |
| GET | `/accuracy` | ✅ | Global accuracy, ECE calibration & rolling drift summary |
| POST | `/accuracy/resolve-now` | ✅ | Force-resolve outstanding predictions (non-prod only) |

### Copilot (`/chat-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| POST | `/message` | ✅ | Grounded Copilot turn (LLM tool loop or deterministic tool fallback) |
| GET | `/sessions` | ✅ | List signed-in user's recent Copilot sessions (max 20) |
| GET | `/sessions/:id` | ✅ | Fetch a single owned Copilot session (`userId` scoped) |
| DELETE | `/sessions/:id` | ✅ | Delete an owned Copilot session |

### Market (`/market-api`)
| Method | Endpoint | Auth | Description |
|---|---|---|---|
| GET | `/summary` | — | Market cap total, top 5 gainers & losers |

### Google Auth
| Method | Endpoint | Description |
|---|---|---|
| POST | `/api/auth/google` | Verify Google OAuth credential, issue JWT |

---

## Deployment

### Backend — Render

1. Create a new **Web Service** on [Render](https://render.com)
2. Set **Build Command** (fail-closed verified ONNX release download):
   `npm ci && node ml/modelRelease.js fetch <RELEASE_TARBALL_URL> <SHA256> && node ml/modelRelease.js verify`
   (Local packaged tarball: `Backend/ml/dist/marketforge-v3-calibrated-20261127-01.tar.gz`)
3. Set **Start Command**: `node server.js`
4. Add all environment variables from `.env.example` under **Environment** (leave `LLM_API_KEY` blank for deterministic tool-only Copilot fallback, or configure Gemini `gemini-4-hydrogen` / OpenAI-compatible `deepseek-flash`).
5. Set `NODE_ENV=production`

To roll back cleanly from `v3-calibrated-20261127-01` to `canonical-20261009-01`, point `Backend/ml/releases/active.json` back to `canonical-20261009-01`, install/fetch the canonical bundle (or run `npm run release:rollback`), and verify via `node ml/modelRelease.js verify`.

### Frontend — Vercel

1. Import the `Frontend` folder into [Vercel](https://vercel.com)
2. Set **Framework Preset**: Vite
3. Add environment variables: `VITE_API_URL=https://your-backend.onrender.com`, `VITE_GOOGLE_CLIENT_ID=<id>` (optional)
4. The included `vercel.json` handles SPA routing rewrites automatically

### Order + Rollback

Deploy in this order — the backend allowlist must know the frontend origin:

1. Deploy backend → note its URL → set `CLIENT_URLS` to include the Vercel URL → redeploy backend.
2. Deploy frontend → smoke-test `/ml-api/accuracy` and one paper trade on the
   production URL (verifies `CLIENT_URLS`, cookies, and `NODE_ENV=production`).
3. Rollback: **app** — Render/Vercel dashboard revert to the previous deploy
   (stateless; no migration to reverse). **Model** — `npm run release:rollback
   && npm run release:verify` from `Backend/`.
   App rollback and model rollback are independent operations: reverting the
   app never touches model bundles, and rolling back a model never touches
   deployed code. Do them separately, verify each separately.

### Database compatibility (all included changes)

New fields are strictly additive and optional — no migration script, no
downtime, rollback-safe:
- `Stock`: `source` (default `'unverified'`), `asOf`/`providerTime`/
  `lastVerifiedAt` (default `null`), `stale` (default `false`).
- `Order`/`Transaction`: `idempotencyKey` (default `undefined`, indexed).
- `PredictionLog`: `model`/`releaseId`/`modelVersion`/`provenance`/`status`/`shadow`/`sessionKey`/`predictedQuantiles`/`conformalQ`/`temperature`/`resolutionReason`/`asOf`/`priceProvenance` (optional defaults; pre-existing rows never relabeled).
- New collections `idempotencyKey` (24h TTL) and `chatSession` (`userId`-scoped, max 30 messages/session, 7-day TTL on `expiresAt`).
- New indexes (`Order`/`Transaction` user+symbol+createdAt,
  `PredictionLog` status/releaseId composites, `Alert`/`PriceAlert`/
  `AutomationRule` compounds) are created automatically by Mongoose on
  connect; on the small MarketForge collections the build cost is negligible.
- Backward compatibility: old documents remain valid (defaults apply on
  read); new documents under an old app version are ignored-field-safe
  (Mongoose strict mode neither reads nor destroys unknown fields on
  plain reads). Rollback limitation: rolling the app back does NOT remove
  new fields/indexes — that is intentional and harmless; re-deploying
  forward picks them back up with zero repair.

### Production smoke-test checklist (run after every deploy)

Use a dedicated test account (e.g. `smoke-<date>@example.com`), never a real
user's account. All money is virtual; ledger entries from smoke trades persist
by design — keep quantities at 1 share.

1. **Public data**: open `/` — hero ticket + fund chart render with genuine
   values; scroll to markets/analytics sections; `GET /stock-api/stocks`
   returns 30 symbols with fresh `asOf`.
2. **Login/session persistence**: log in → hard-reload → still authenticated
   (cookie `Secure` + `SameSite=None` over HTTPS; `lax` only in dev).
   Log out → `/dashboard` redirects to `/login`.
3. **Profile saving**: change username → reload → persisted; avatar upload
   optional (503 without Cloudinary config is expected, not a failure).
4. **Dedicated-account paper trade**: buy 1 share of AAPL → receipt shows →
   `/activity` lists it → sell 1 share → balances reconcile.
5. **Google button (if `VITE_GOOGLE_CLIENT_ID` set)**: button renders on
   `/login`; a consent-completed sign-in lands on `/dashboard`. Requires the
   production URL in Google Cloud Console → Credentials → OAuth client →
   **Authorized JavaScript origins** (same client ID in backend
   `GOOGLE_CLIENT_ID` and frontend `VITE_GOOGLE_CLIENT_ID`).
6. **ML**: `GET /ml-api/accuracy` 200; one `/predict/AAPL` returns
   direction + basis (never a percentage claim).

The pre-redesign landing is archived byte-identical with restoration steps in
`Frontend/src/legacy-landing/README.md` (never bundled — verified 0 bytes in
the production build).

After deploying both, update `CLIENT_URLS` in your Render backend env to include your Vercel frontend URL.

---

## Environment Variables Reference

### Backend

| Variable | Description |
|---|---|
| `DB_URL` | MongoDB Atlas connection string |
| `PORT` | Server port (default: 4000) |
| `SECRET_KEY` | JWT signing secret |
| `CLIENT_URL` | Primary frontend URL (dev) |
| `CLIENT_URLS` | Comma-separated allowed origins (prod) |
| `NODE_ENV` | `development` or `production` |
| `COOKIE_SAME_SITE` | Cookie SameSite attribute (defaults: lax dev / none prod) |
| `CLOUDINARY_CLOUD_NAME` | Cloudinary cloud name |
| `CLOUDINARY_API_KEY` | Cloudinary API key |
| `CLOUDINARY_API_SECRET` | Cloudinary API secret |
| `GOOGLE_CLIENT_ID` | Google OAuth 2.0 client ID |
| `AUTOMATION_INTERVAL_CRON` | Cron schedule for automation jobs (default: `*/15 * * * *`) |
| `ACCURACY_RESOLVE_CRON` | ET cron schedule for accuracy resolution (default: `30 16 * * 1-5`) |
| `CONTEXT_WARM_CRON` | ET post-close cron schedule for V3 context warmup (default: `15 16 * * 1-5`) |
| `MAX_AUTOMATION_TRADES_PER_DAY` | Daily cap for automated trades per user |
| `ML_DEMO_MODE` | **Never `true` in production** — demo accuracy is force-disabled when `NODE_ENV=production`, but leave it unset to avoid confusion |
| `ML_AUTOMATION_ALLOW_HEURISTIC` | Opt-in to allow BUY/SELL on heuristic fallback (default blocked) |
| `ML_AUTOMATION_ALLOW_EXPERIMENTAL` | Opt-in to allow BUY/SELL on experimental v2 models (default blocked) |
| `ML_AUTOMATION_ALLOW_UNVERIFIED_ALPHA` | Opt-in to allow BUY/SELL when release `alphaVerified=false` (default blocked) |
| `ML_AUTOMATION_IGNORE_DRIFT` | Emergency bypass for `MODEL_DRIFT_GUARD` (default blocked) |
| `ML_SHADOW_DIR` | Optional unpromoted shadow V3 ONNX directory for background telemetry |
| `ML_QUOTE_MAX_AGE_MINUTES` | Quote freshness for prediction-driven trades (default 5760 = 4 days) |
| `ACCURACY_UNRESOLVABLE_AFTER_DAYS` | Zero-candle logs older than this are marked unresolvable (default 30) |
| `LLM_PROVIDER` | Copilot provider: `openai-compatible` or `gemini` |
| `LLM_BASE_URL` | Provider API base URL |
| `LLM_API_KEY` | Provider key (omit for deterministic tool-only fallback) |
| `LLM_MODEL` | e.g. `deepseek-chat`, `deepseek-flash`, or `gemini-4-hydrogen` |
| `LLM_THINKING_LEVEL` | Gemini thinking budget (`minimal`, `low`, `medium`, `high`; default `low`) |
| `CHAT_DAILY_MAX_TURNS` | Per-user daily Copilot turn limit (default 40) |
| `CHAT_RATE_LIMIT_MAX` | 15-minute route rate limit for `POST /chat-api/message` (default 30) |
| `AUTH_RATE_LIMIT_MAX` | Test-only escape hatch for the isolated audit backend (production default 20) — never raise in production |

> Production cookies require `COOKIE_SAME_SITE=none` **plus HTTPS**; the
> default is `lax` in development and `none` in production.

### Frontend

| Variable | Description |
|---|---|
| `VITE_API_URL` | Backend base URL |
| `VITE_GOOGLE_CLIENT_ID` | Google OAuth client ID (optional; Google button shows a disabled notice without it) |

---

## Author

**K Chethan Sai** — Roll No: 24EG110A17  
GitHub: [@KChethansai](https://github.com/KChethansai)
