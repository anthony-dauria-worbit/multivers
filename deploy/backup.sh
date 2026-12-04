#!/usr/bin/env bash
# Sauvegarde quotidienne des données (comptes, personas, conversations, images).
# Garde les 14 dernières. Installé via cron (voir DEPLOY.md).
set -euo pipefail
DEST=/var/backups/multivers
mkdir -p "$DEST"
tar --exclude=multivers/.npm -czf "$DEST/multivers-$(date +%F).tar.gz" -C /var/lib multivers
ls -1t "$DEST"/multivers-*.tar.gz | tail -n +15 | xargs -r rm --
