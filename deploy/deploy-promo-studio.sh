#!/usr/bin/env bash
# Deploy standalone Branch #6 Promo Studio Workbench to apiproxynew (/opt/branch6-promo-studio, port 18498).
set -euo pipefail

HOST=${DEPLOY_HOST:-apiproxynew}
APP=/opt/branch6-promo-studio
cd "$(dirname "$0")/.."

echo "==> Syncing promo-studio/ to $HOST:$APP"
ssh "$HOST" "mkdir -p $APP"
rsync -az --delete \
  --exclude '.venv/' --exclude 'data/' --exclude '__pycache__/' --exclude '*.pyc' --exclude 'qa_out/' \
  ./ "$HOST:$APP/"

echo "==> Installing Python environment & Playwright Chromium on $HOST"
ssh "$HOST" "set -e
  if [ ! -x $APP/.venv/bin/python ]; then
    /usr/local/bin/uv venv $APP/.venv --python 3.12 -q
  fi
  /usr/local/bin/uv pip install --python $APP/.venv/bin/python -q fastapi uvicorn python-multipart playwright pillow numpy scipy httpx argon2-cffi python-dotenv alibabacloud-dypnsapi20170525 edge-tts
  $APP/.venv/bin/playwright install chromium
"

echo "==> Installing & restarting branch6-promo-studio.service"
rsync -az deploy/branch6-promo-studio.service "$HOST:/etc/systemd/system/"
ssh "$HOST" "set -e
  systemctl daemon-reload
  systemctl enable branch6-promo-studio
  systemctl restart branch6-promo-studio
  for i in \$(seq 1 25); do curl -fs http://127.0.0.1:18498/api/health >/dev/null && break; sleep 1; done
  curl -fs http://127.0.0.1:18498/api/health
"
echo
echo "==> Live at https://bianju.webaiproxy.top/promo/"
