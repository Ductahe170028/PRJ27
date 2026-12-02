#!/usr/bin/env bash
# Restores what backup.sh saved. Safe by default: without --apply it only shows what is inside.
#
#   sudo restore.sh latest                    show the newest local backup
#   sudo restore.sh <file.tar.gz|s3://...>    show that backup
#   sudo restore.sh <source> --apply          really restore
#
# --apply first takes a "pre-restore" backup of the current state, then copies back ONLY
# the known files (api.env, backup.env, .htpasswd-gamecreator, gamecreator.conf, /etc/letsencrypt),
# whatever else the archive might contain. It does not deploy code: after a restore on a new
# machine run a deploy (or rollback.sh --restart if a release is already installed).
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib.sh"

NGINX_DIR="${NGINX_DIR:-/etc/nginx}"
LE_DIR="${LE_DIR:-/etc/letsencrypt}"
BIN_DIR="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"

tmp=""
trap '[[ -z "$tmp" ]] || rm -rf "$tmp"' EXIT

main() {
  local src="${1:-}" apply=0
  [[ "${2:-}" == "--apply" ]] && apply=1
  [[ -n "$src" ]] || die "Cách dùng: restore.sh <latest|file.tar.gz|s3://...> [--apply]"
  [[ "$(id -u)" -eq 0 || "${GC_ALLOW_NONROOT:-0}" == "1" ]] || die "Chạy bằng sudo."
  require_commands tar sha256sum

  tmp="$(mktemp -d)"
  local archive="$tmp/restore.tar.gz" checksum=""
  case "$src" in
    latest)
      local newest; newest="$(ls -1t "$GC_ROOT"/backups/gamecreator-*.tar.gz 2>/dev/null | head -n1 || true)"
      [[ -n "$newest" ]] || die "Chưa có backup nào trong $GC_ROOT/backups."
      cp "$newest" "$archive"; [[ ! -f "$newest.sha256" ]] || checksum="$newest.sha256"; log "Dùng $newest" ;;
    s3://*)
      require_commands aws
      aws s3 cp --only-show-errors "$src" "$archive"
      aws s3 cp --only-show-errors "$src.sha256" "$tmp/restore.sha256" 2>/dev/null && checksum="$tmp/restore.sha256" || true ;;
    *)
      [[ -f "$src" ]] || die "Không thấy file $src"
      cp "$src" "$archive"; [[ ! -f "$src.sha256" ]] || checksum="$src.sha256" ;;
  esac

  if [[ -n "$checksum" ]]; then
    local want; want="$(cut -d' ' -f1 "$checksum")"
    echo "$want  $archive" | sha256sum -c --quiet - || die "sha256 không khớp: archive bị hỏng."
    log "sha256 khớp."
  else
    log "Cảnh báo: không có file .sha256 để kiểm tra."
  fi
  tar -tzf "$archive" >/dev/null || die "Archive không đọc được."

  echo "----- MANIFEST -----"
  tar -xzOf "$archive" MANIFEST.txt || die "Archive không có MANIFEST.txt (không phải backup của dự án này)."
  echo "--------------------"
  if (( apply == 0 )); then
    log "Chế độ xem (dry-run). Không có gì bị thay đổi. Thêm --apply để khôi phục thật."
    return 0
  fi

  log "Tạo bản backup an toàn của trạng thái hiện tại (pre-restore)"
  "$BIN_DIR/backup.sh" pre-restore || log "Cảnh báo: không tạo được pre-restore backup (máy mới chưa có gì để lưu?)."

  local stage="$tmp/stage"; mkdir -p "$stage"
  tar -xzpf "$archive" -C "$stage" --no-same-owner --exclude=MANIFEST.txt
  local restored=0

  restore_file() { # <path-in-archive-without-leading-slash> <dest> <owner:group> <mode>
    [[ -f "$stage/$1" ]] || return 0
    mkdir -p "$(dirname "$2")"
    install -m "$4" -o "${3%%:*}" -g "${3##*:}" "$stage/$1" "$2"
    log "Khôi phục $2"; restored=$((restored + 1))
  }
  local web_group=root; getent group www-data >/dev/null 2>&1 && web_group=www-data
  restore_file "${GC_ROOT#/}/shared/api.env"    "$GC_ROOT/shared/api.env"    "$GC_USER:$GC_USER" 600
  restore_file "${GC_ROOT#/}/shared/backup.env" "$GC_ROOT/shared/backup.env" "$GC_USER:$GC_USER" 600
  restore_file "${NGINX_DIR#/}/.htpasswd-gamecreator" "$NGINX_DIR/.htpasswd-gamecreator" "root:$web_group" 640
  restore_file "${NGINX_DIR#/}/sites-available/gamecreator.conf" "$NGINX_DIR/sites-available/gamecreator.conf" "root:root" 644
  if [[ -d "$stage/${LE_DIR#/}" ]]; then
    mkdir -p "$LE_DIR"; cp -a "$stage/${LE_DIR#/}/." "$LE_DIR/"
    log "Khôi phục $LE_DIR"; restored=$((restored + 1))
  fi
  (( restored > 0 )) || die "Archive không chứa file nào thuộc danh sách khôi phục."

  # Pick the restored files up. Both steps are skipped when the piece is not installed.
  if command -v nginx >/dev/null 2>&1 && [[ -e "$NGINX_DIR/sites-enabled/gamecreator.conf" ]]; then
    if nginx -t 2>/dev/null; then systemctl reload nginx && log "Đã reload nginx."; else log "CẢNH BÁO: nginx -t lỗi, chưa reload. Chạy 'sudo nginx -t' để xem."; fi
  fi
  if [[ -L "$GC_ROOT/current" ]]; then
    runuser -u "$GC_USER" -- env HOME="$(getent passwd "$GC_USER" | cut -d: -f6)" "$BIN_DIR/rollback.sh" --restart
  else
    log "Chưa có release nào. Chạy deploy (GitHub Actions) để cài code."
  fi
  log "Khôi phục xong."
}

main "$@"
exit 0
