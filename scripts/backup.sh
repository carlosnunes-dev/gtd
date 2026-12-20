#!/bin/sh
# Cópia de segurança diária dos dados das contas do GTD (/var/lib/gtd).
#
# 1. Cria um .tar.gz em /var/backups/gtd (mantém os últimos 7 dias no servidor).
# 2. Se existir o remoto rclone "gtddrive" (Google Drive, pasta "Cópias de segurança de projetos/GTD"),
#    envia-o para lá com esta rotação:
#      diarias/   uma cópia por dia, guardada 7 dias
#      semanais/  a de domingo, guardada 1 mês
#      mensais/   a do dia 1, guardada 1 ano
#
# Instalar (como root), uma única vez — ver README, secção "Cópias de segurança":
#   cp /var/www/html/site-apensarem/gtd/scripts/backup.sh /usr/local/bin/gtd-backup
#   chmod 755 /usr/local/bin/gtd-backup
#   echo '30 3 * * * root /usr/local/bin/gtd-backup >> /var/log/gtd-backup.log 2>&1' > /etc/cron.d/gtd-backup
# Repor: tar -xzf gtd-AAAA-MM-DD.tar.gz -C /var/lib && chown -R www-data: /var/lib/gtd
set -eu
DATA="${GTD_DATA_DIR:-/var/lib/gtd}"
DEST="${GTD_BACKUP_DIR:-/var/backups/gtd}"
REMOTE="${GTD_BACKUP_REMOTE:-gtddrive}"
TODAY="$(date +%F)"
NAME="gtd-$TODAY.tar.gz"

mkdir -p "$DEST"
chmod 700 "$DEST"
OUT="$DEST/$NAME"
# Os ficheiros de dados são escritos de forma atómica (rename), por isso a cópia é consistente por ficheiro
tar -czf "$OUT.tmp" --exclude='*.lock' --exclude='*.tmp*' -C "$(dirname "$DATA")" "$(basename "$DATA")"
mv "$OUT.tmp" "$OUT"
chmod 600 "$OUT"
find "$DEST" -name 'gtd-*.tar.gz' -mtime +6 -delete
echo "$(date '+%F %T') cópia local: $OUT ($(du -h "$OUT" | cut -f1))"

# ---- Google Drive (rclone) ----
if ! command -v rclone >/dev/null 2>&1 || ! rclone listremotes 2>/dev/null | grep -qx "$REMOTE:"; then
  echo "$(date '+%F %T') rclone/remoto $REMOTE: não configurado; só cópia local"
  exit 0
fi
R="rclone --retries 3 --low-level-retries 10"
for d in diarias semanais mensais; do $R mkdir "$REMOTE:$d"; done
$R copyto "$OUT" "$REMOTE:diarias/$NAME"
[ "$(date +%u)" = 7 ] && $R copyto "$OUT" "$REMOTE:semanais/$NAME"
[ "$(date +%d)" = 01 ] && $R copyto "$OUT" "$REMOTE:mensais/$NAME"
# Rotação pela data de modificação dos ficheiros no Drive
$R delete "$REMOTE:diarias" --min-age 7d --include 'gtd-*.tar.gz'
$R delete "$REMOTE:semanais" --min-age 32d --include 'gtd-*.tar.gz'
$R delete "$REMOTE:mensais" --min-age 366d --include 'gtd-*.tar.gz'
echo "$(date '+%F %T') enviada para o Google Drive ($REMOTE:)"
