#!/usr/bin/env bash
# Mise à jour sur le VPS, après avoir envoyé la nouvelle version du code dans /opt/multivers.
# Usage (sur le VPS) : sudo bash /opt/multivers/deploy/update.sh
set -euo pipefail
cd /opt/multivers
chown -R multivers:multivers /opt/multivers
sudo -u multivers npm ci --no-audit --no-fund
sudo -u multivers bash -c "cd mobile && npm ci --no-audit --no-fund"
sudo -u multivers npm run build:web
systemctl restart multivers
sleep 3
systemctl --no-pager --lines=5 status multivers
