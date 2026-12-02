#!/usr/bin/env bash
# One-time (and safe to repeat) preparation of the EC2 instance for CI/CD deploys.
# Run it as ubuntu from a checkout of the repo (the old /home/ubuntu/PRJ27 is fine):
#
#   bash deploy/bin/bootstrap.sh --env-from /home/ubuntu/PRJ27/apps/api/.env
#
# What it does (each step prints what it did, nothing is deleted):
#   1. checks node >= 22, npm, pm2, curl, flock, tar (aws cli only warns)
#   2. creates /opt/gamecreator/{bin,releases,shared} owned by ubuntu
#   3. copies the scripts of this checkout to /opt/gamecreator/bin
#   4. creates shared/api.env: copied from --env-from, else from apps/api/.env.example (you must fill it)
#   5. leaves /var/www/gamecreator untouched until a release exists; deploy.sh then turns it into a
#      symlink to /opt/gamecreator/current/web (the old real directory is renamed to
#      /var/www/gamecreator.pre-cicd-<time>, not deleted)
#   6. installs a daily backup in /etc/cron.d/gamecreator-backup (03:17 UTC)
set -euo pipefail
here="$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")"
# shellcheck source=lib.sh
. "$here/lib.sh"

main() {
  local env_from=""
  while (( $# > 0 )); do
    case "$1" in
      --env-from) env_from="${2:-}"; shift 2 ;;
      *) die "Tham số lạ: $1 (chỉ có --env-from <file>)" ;;
    esac
  done
  require_not_root
  require_commands node npm pm2 curl flock tar sudo
  require_node_22
  command -v aws >/dev/null 2>&1 || log "Cảnh báo: chưa có aws cli (cần để tải release từ S3 và upload backup): sudo snap install aws-cli --classic"
  sudo -n true 2>/dev/null || die "User $(id -un) cần sudo không hỏi mật khẩu để tạo /opt/gamecreator và /var/www."

  log "Tạo $GC_ROOT"
  sudo install -d -o "$GC_USER" -g "$GC_USER" -m 755 "$GC_ROOT" "$GC_ROOT/bin" "$GC_ROOT/releases"
  sudo install -d -o "$GC_USER" -g "$GC_USER" -m 700 "$GC_ROOT/shared"

  log "Cài script vào $GC_ROOT/bin"
  install -m 755 "$here"/*.sh "$GC_ROOT/bin/"

  if [[ -f "$GC_ROOT/shared/api.env" ]]; then
    log "Giữ nguyên $GC_ROOT/shared/api.env (đã có)."
  elif [[ -n "$env_from" ]]; then
    [[ -f "$env_from" ]] || die "Không thấy $env_from"
    install -m 600 "$env_from" "$GC_ROOT/shared/api.env"
    log "Đã chép $env_from -> $GC_ROOT/shared/api.env (quyền 600). Nội dung không được in ra."
  else
    install -m 600 "$here/../../apps/api/.env.example" "$GC_ROOT/shared/api.env"
    log "Đã tạo $GC_ROOT/shared/api.env từ mẫu. PHẢI điền GEMINI_API_KEY/GROQ_API_KEY: nano $GC_ROOT/shared/api.env"
  fi

  # The web directory is switched to a symlink by deploy.sh once the first release is healthy, so the
  # site that is online now keeps working in between. Only re-point it here if a release already exists.
  if ensure_web_link; then
    log "$GC_WEB_LINK -> $GC_ROOT/current/web"
  else
    log "Giữ nguyên $GC_WEB_LINK (web đang chạy). deploy.sh sẽ chuyển nó thành symlink ở lần deploy đầu tiên."
  fi

  printf '17 3 * * * root GC_ROOT=%s GC_USER=%s %s/bin/backup.sh >> /var/log/gamecreator-backup.log 2>&1\n' \
    "$GC_ROOT" "$GC_USER" "$GC_ROOT" | sudo tee /etc/cron.d/gamecreator-backup >/dev/null
  sudo chmod 644 /etc/cron.d/gamecreator-backup
  log "Đã đặt backup hằng ngày: /etc/cron.d/gamecreator-backup"

  cat <<EOF

Xong. Việc tiếp theo:
  - Nếu chưa làm: đặt GC_BACKUP_S3 để backup lên S3:
      echo 'GC_BACKUP_S3=s3://TEN-BUCKET/backups' | tee -a $GC_ROOT/shared/backup.env
  - Chạy thử backup:   sudo $GC_ROOT/bin/backup.sh
  - Deploy đầu tiên:   push lên main, hoặc chạy workflow "Deploy" trong tab Actions.
EOF
}

main "$@"
exit 0
