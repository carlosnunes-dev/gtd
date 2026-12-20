#!/bin/sh
# Cópia de segurança diária dos dados das contas do GTD.
# Guarda um .tar.gz por dia em /var/backups/gtd e apaga os que têm mais de 14 dias.
# Instalar (como root), uma única vez:
#   cp /var/www/html/site-apensarem/gtd/scripts/backup.sh /usr/local/bin/gtd-backup
#   chmod 755 /usr/local/bin/gtd-backup
#   echo '30 3 * * * root /usr/local/bin/gtd-backup' > /etc/cron.d/gtd-backup
# Repor: parar de usar a app, extrair o ficheiro do dia por cima de /var/lib/gtd
#   (tar -xzf /var/backups/gtd/gtd-AAAA-MM-DD.tar.gz -C /var/lib) e chown -R www-data /var/lib/gtd
set -eu
DATA="${GTD_DATA_DIR:-/var/lib/gtd}"
DEST="${GTD_BACKUP_DIR:-/var/backups/gtd}"
KEEP="${GTD_BACKUP_DAYS:-14}"

mkdir -p "$DEST"
chmod 700 "$DEST"
OUT="$DEST/gtd-$(date +%F).tar.gz"
# Os ficheiros são escritos de forma atómica (rename), por isso a cópia é consistente por ficheiro
tar -czf "$OUT.tmp" --exclude='*.lock' --exclude='*.tmp*' -C "$(dirname "$DATA")" "$(basename "$DATA")"
mv "$OUT.tmp" "$OUT"
chmod 600 "$OUT"
find "$DEST" -name 'gtd-*.tar.gz' -mtime +"$KEEP" -delete
