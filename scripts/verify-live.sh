#!/usr/bin/env bash
set -euo pipefail

# Live isolated DB + headless Chromium verification helper.
# Usage: ./scripts/verify-live.sh "<TEST_DB_URL>"
# Never pass a production database URI.

TEST_DB_URL="${1:-${TEST_DB_URL:-}}"
if [[ -z "$TEST_DB_URL" ]]; then
  echo "Usage: $0 <TEST_DB_URL>" >&2
  exit 2
fi

ROOT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
BACKEND_DIR="$ROOT_DIR/Backend"
FRONTEND_DIR="$ROOT_DIR/Frontend"

# Fail-closed guard using canonical seedGuard (parses only DB path, never credentials/host)
SEED_CHECK=$(
  cd "$BACKEND_DIR" && TEST_DB_URL="$TEST_DB_URL" node -e "
    import('./config/seedGuard.js').then(({ getSeedGuardDecision }) => {
      const r = getSeedGuardDecision(process.env.TEST_DB_URL, '');
      if (!r.ok) { console.error(r.reason); process.exit(2); }
      console.log('Isolated test DB verified:', r.dbName);
    });
  "
)
echo "$SEED_CHECK"

echo "[1/5] Checking Playwright Chromium installation..."
if ! ls -d "$HOME/.cache/ms-playwright/chromium"* >/dev/null 2>&1; then
  echo "Chromium not cached in ~/.cache/ms-playwright; installing via Playwright..."
  (cd "$FRONTEND_DIR" && npx playwright install chromium)
fi

echo "[2/5] Running Backend Phase 0 isolated DB transaction & idempotency gates..."
(cd "$BACKEND_DIR" && DB_URL="$TEST_DB_URL" node scripts/verifyPhase0.js)

echo "[3/5] Seeding isolated Playwright test DB universe..."
(cd "$BACKEND_DIR" && PWTEST_DB_URL="$TEST_DB_URL" node scripts/seedPwTest.js) || true

echo "[4/5] Starting isolated Backend (4101) & Frontend (5173)..."
BACKEND_PID=""
FRONTEND_PID=""
cleanup() {
  [[ -n "$FRONTEND_PID" ]] && kill "$FRONTEND_PID" 2>/dev/null || true
  [[ -n "$BACKEND_PID" ]] && kill "$BACKEND_PID" 2>/dev/null || true
}
trap cleanup EXIT INT TERM

(
  cd "$BACKEND_DIR"
  DB_URL="$TEST_DB_URL" \
  SECRET_KEY="${SECRET_KEY:-pwtest-secret-key-change-me}" \
  PORT=4101 \
  NODE_ENV=test \
  ML_DEMO_MODE=false \
  AUTH_RATE_LIMIT_MAX=500 \
  node server.js
) >/tmp/mf-verify-backend.log 2>&1 &
BACKEND_PID=$!

(
  cd "$FRONTEND_DIR"
  VITE_API_URL="http://localhost:4101" \
  VITE_GOOGLE_CLIENT_ID="" \
  npx vite --port 5173
) >/tmp/mf-verify-frontend.log 2>&1 &
FRONTEND_PID=$!

for _ in $(seq 1 30); do
  if curl -fsS "http://localhost:4101/ml-api/model-status" >/dev/null 2>&1 && \
     curl -fsS "http://localhost:5173/" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

echo "[5/5] Running Playwright E2E dashboard geometry + copilot drawer specs..."
(
  cd "$FRONTEND_DIR"
  npx playwright test e2e/19-dashboard-geometry.spec.js e2e/20-chatbot.spec.js --project=chromium-desktop --project=chromium-mobile
)

echo "Live isolated DB + Playwright E2E verification PASSED."
