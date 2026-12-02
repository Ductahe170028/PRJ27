#!/usr/bin/env bash
# Backs up everything that exists only on this server. Code is in git and every release
# is in S3, and the app has no database, so this is a small archive:
#   shared/api.env                       API keys and limits
#   /etc/nginx/.htpasswd-gamecreator     Basic Auth password hash
#   /etc/nginx/sites-available/gamecreator.conf   the edited copy of deploy/nginx/gamecreator.conf
#   /etc/letsencrypt                     TLS certificates, private keys, certbot account
#
#   sudo /opt/gamecreator/bin/backup.sh [tag]
#
# The archive contains secrets: it is written with mode 600 in a root-only directory.
# Optional upload: put GC_BACKUP_S3=s3://bucket/backups in /opt/gamecreator/shared/backup.env
# (the bucket should have default encryption and public access blocked).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib.sh"

NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
LE_DIR="${LE_DIR:-/etc/letsencrypt}"
GC_BACKUP_KEEP="${GC_BACKUP_KEEP:-14}"

# Global (not local) because the EXIT trap runs after main() has returned.
tmp=""
trap '[[ -z "$tmp" ]] || rm -rf "$tmp"' EXIT

main() {
  local tag="${1:-}"
  [[ "$(id -u)" -eq 0 || "${GC_ALLOW_NONROOT:-0}" == "1" ]] || die "Chạy bằng sudo (cần đọc /etc/letsencrypt và .htpasswd)."
  [[ -z "$tag" || "$tag" =~ ^[A-Za-z0-9_-]+$ ]] || die "tag chỉ gồm chữ, số, gạch dưới, gạch ngang."
  require_commands tar sha256sum
  acquire_lock_for_backup

  # Reads two known keys from backup.env instead of sourcing it (it is writable by the app user).
  local conf="$GC_ROOT/shared/backup.env" s3="${GC_BACKUP_S3:-}"
  if [[ -z "$s3" && -f "$conf" ]]; then s3="$(grep -E '^GC_BACKUP_S3=' "$conf" | tail -n1 | cut -d= -f2- || true)"; fi

  local dir="$GC_ROOT/backups" stamp name out
  stamp="$(date -u +%Y%m%dT%H%M%SZ)"
  name="gamecreator-${stamp}${tag:+-$tag}.tar.gz"
  umask 077
  mkdir -p "$dir"; chmod 700 "$dir"
  out="$dir/$name"
  tmp="$(mktemp -d)"

  local paths=() p
  for p in "$GC_ROOT/shared/api.env" "$GC_ROOT/shared/backup.env" "$NGINX_DIR/.htpasswd-gamecreator" \
           "$NGINX_DIR/sites-available/gamecreator.conf" "$LE_DIR"; do
    if [[ -e "$p" ]]; then paths+=("${p#/}"); else log "Bỏ qua (chưa có): $p"; fi
  done
  (( ${#paths[@]} > 0 )) || die "Không có gì để backup."

  {
    echo "created_utc=$stamp"
    echo "host=$(hostname)"
    echo "release=$(basename "$(link_target current)")"
    echo "node=$(node -v 2>/dev/null || echo unknown)"
    printf 'path=/%s\n' "${paths[@]}"
  } > "$tmp/MANIFEST.txt"

  tar -czpf "$out" -C "$tmp" MANIFEST.txt -C / "${paths[@]}"
  tar -tzf "$out" >/dev/null || die "Archive vừa tạo bị lỗi."
  ( cd "$dir" && sha256sum "$name" > "$name.sha256" )
  log "Đã tạo $out ($(du -h "$out" | cut -f1))"

  if [[ -n "$s3" ]]; then
    require_commands aws
    aws s3 cp --only-show-errors --sse AES256 "$out" "${s3%/}/$name"
    aws s3 cp --only-show-errors --sse AES256 "$out.sha256" "${s3%/}/$name.sha256"
    log "Đã tải lên ${s3%/}/$name"
  else
    log "Chưa đặt GC_BACKUP_S3: chỉ có bản trên chính máy này (mất máy là mất backup)."
  fi

  # Local retention: newest N (pre-restore backups count too).
  local old
  while IFS= read -r old; do rm -f "$old" "$old.sha256"; log "Xóa backup cũ $(basename "$old")"; done \
    < <(ls -1t "$dir"/gamecreator-*.tar.gz 2>/dev/null | tail -n +"$((GC_BACKUP_KEEP + 1))")
}

# Same lock as deploy so a backup never reads api.env in the middle of a restore/deploy.
acquire_lock_for_backup() {
  mkdir -p "$GC_ROOT"
  # backup runs as root, deploy as $GC_USER. Whoever creates the lock file must not lock the other
  # out, so: create it owned by $GC_USER if missing, and open it read-only (flock needs no write access).
  [[ -e "$GC_ROOT/.lock" ]] || install -o "$GC_USER" -g "$GC_USER" -m 644 /dev/null "$GC_ROOT/.lock"
  exec 9<"$GC_ROOT/.lock"
  flock -w 120 9 || die "Không lấy được khóa (deploy đang chạy quá lâu?)."
}

main "$@"
exit 0
