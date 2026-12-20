#!/bin/sh
# Cópias de segurança dos dados das contas do GTD, guardadas no Google Drive (via rclone).
#   diarias/   uma por dia,    ficam as últimas 7
#   semanais/  uma por semana, ficam as últimas 5 (cobre um mês)
#   mensais/   uma por mês,    ficam as últimas 12
# A limpeza é por número de cópias, não por data: se as cópias falharem durante
# algum tempo, as antigas não desaparecem. O que sai vai para o lixo do Drive.
#
# Instalar (como root):
#   cp scripts/backup.sh /usr/local/bin/gtd-backup && chmod 755 /usr/local/bin/gtd-backup
#   echo 'GTD_BACKUP_FOLDER_ID=<ID da pasta no Drive>' > /etc/gtd-backup.conf
#   echo '30 3 * * * root /usr/local/bin/gtd-backup >> /var/log/gtd-backup.log 2>&1' > /etc/cron.d/gtd-backup
# Repor: descarregar o ficheiro pretendido, parar de usar a app e
#   tar -xzf gtd-....tar.gz -C /var/lib && chown -R www-data /var/lib/gtd
set -eu
umask 077
CONF="${GTD_BACKUP_CONF:-/etc/gtd-backup.conf}"
if [ -r "$CONF" ]; then . "$CONF"; fi
DATA="${GTD_DATA_DIR:-/var/lib/gtd}"
REMOTE="${GTD_BACKUP_REMOTE:-gdrive:}"
FOLDER="${GTD_BACKUP_FOLDER_ID:?falta GTD_BACKUP_FOLDER_ID em $CONF}"

log() { echo "$(date '+%F %T') $*"; }
drive() { rclone --drive-root-folder-id "$FOLDER" "$@"; }

TMP="$(mktemp -d)"
trap 'rm -rf "$TMP"' EXIT
trap 'exit 1' INT TERM

# Os ficheiros de dados são escritos de forma atómica (rename), por isso a cópia é consistente por ficheiro
tar -czf "$TMP/gtd.tar.gz" --exclude='*.lock' --exclude='*.tmp*' -C "$(dirname "$DATA")" "$(basename "$DATA")"
tar -tzf "$TMP/gtd.tar.gz" > /dev/null

# guardar <pasta> <nome> <quantas ficam> <sempre|uma-vez>
guardar() {
  drive mkdir "$REMOTE$1"
  lista="$(drive lsf --files-only "$REMOTE$1")"
  if [ "$4" = sempre ] || ! printf '%s\n' "$lista" | grep -qxF "$2"; then
    drive copyto "$TMP/gtd.tar.gz" "$REMOTE$1/$2"
    log "guardada $1/$2"
  fi
  # Só toca em ficheiros com o nome das nossas cópias
  lista="$(drive lsf --files-only "$REMOTE$1")"
  printf '%s\n' "$lista" | grep -E '^gtd-[0-9]{4}-[0-9S-]+\.tar\.gz$' | sort -r | tail -n +"$(($3 + 1))" |
    while IFS= read -r velha; do
      drive deletefile "$REMOTE$1/$velha" < /dev/null
      log "retirada $1/$velha"
    done
}

guardar diarias  "gtd-$(date +%F).tar.gz"     7  sempre
guardar semanais "gtd-$(date +%G-S%V).tar.gz" 5  uma-vez
guardar mensais  "gtd-$(date +%Y-%m).tar.gz"  12 uma-vez
log "concluído"
