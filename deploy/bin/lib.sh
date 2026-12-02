#!/usr/bin/env bash
# Shared helpers for deploy/bin/*.sh. Sourced, never executed on its own.
#
# On-server layout (created by bootstrap.sh):
#   /opt/gamecreator/bin/                scripts (self-updated by every deploy)
#   /opt/gamecreator/releases/<id>/      one directory per release (api, web, node_modules, deploy/)
#   /opt/gamecreator/current  -> releases/<id>     the running release
#   /opt/gamecreator/previous -> releases/<id>     the release before it (rollback target)
#   /opt/gamecreator/shared/api.env      secrets (API keys); never inside a release, never in git
#   /opt/gamecreator/backups/            archives made by backup.sh
#   /var/www/gamecreator -> /opt/gamecreator/current/web      what Nginx serves

GC_ROOT="${GC_ROOT:-/opt/gamecreator}"
GC_USER="${GC_USER:-ubuntu}"
GC_APP_NAME="${GC_APP_NAME:-gamecreator-api}"
GC_PORT="${GC_PORT:-3001}"
GC_WEB_LINK="${GC_WEB_LINK:-/var/www/gamecreator}"
GC_KEEP_RELEASES="${GC_KEEP_RELEASES:-5}"

log() { printf '[%s] %s\n' "$(date -u +%H:%M:%S)" "$*"; }
die() { printf '[LỖI] %s\n' "$*" >&2; exit 1; }

# Non-interactive shells (SSM, cron) do not load nvm. Pick it up when node is not on PATH.
if ! command -v node >/dev/null 2>&1; then
  nvm_script="${NVM_DIR:-$HOME/.nvm}/nvm.sh"
  if [[ -s "$nvm_script" ]]; then
    set +u; . "$nvm_script" >/dev/null 2>&1 || true; set -u
  fi
fi

# One deploy/rollback at a time. The lock is released when the script exits.
acquire_lock() {
  mkdir -p "$GC_ROOT"
  exec 9>"$GC_ROOT/.lock"
  flock -n 9 || die "Đang có một lần deploy/rollback khác chạy. Thử lại sau."
}

require_not_root() {
  if [[ "$(id -u)" -eq 0 && "${GC_ALLOW_ROOT:-0}" != "1" ]]; then
    die "Không chạy bằng root (pm2 sẽ chạy ứng dụng dưới quyền root). Dùng: sudo -u $GC_USER -H $0 ..."
  fi
}

require_commands() {
  local missing=() c
  for c in "$@"; do command -v "$c" >/dev/null 2>&1 || missing+=("$c"); done
  (( ${#missing[@]} == 0 )) || die "Thiếu lệnh: ${missing[*]}"
}

require_node_22() {
  local major
  major="$(node -p 'process.versions.node.split(".")[0]')"
  (( major >= 22 )) || die "Cần Node.js >= 22, máy đang có $(node -v)."
}

# Waits until /api/health answers {"status":"ok"} on the given port (default GC_PORT), at most ~30 s.
health_check() {
  local port="${1:-$GC_PORT}" i
  for i in $(seq 1 30); do
    if curl -fsS --max-time 2 "http://127.0.0.1:${port}/api/health" 2>/dev/null | grep -q '"status":"ok"'; then
      return 0
    fi
    sleep 1
  done
  return 1
}

# Atomically points $GC_ROOT/<name> at <target-dir> (rename of a fresh symlink).
set_link() {
  local name="$1" target="$2"
  ln -sfn "$target" "$GC_ROOT/.$name.new"
  mv -T "$GC_ROOT/.$name.new" "$GC_ROOT/$name"
}

# Full path of the release a link points to, or empty if the link does not exist.
link_target() { if [[ -L "$GC_ROOT/$1" ]]; then readlink -f "$GC_ROOT/$1"; fi; }

# Makes $GC_WEB_LINK (what Nginx serves) a symlink to $GC_ROOT/current/web. An existing real
# directory (the pre-CI/CD web build) is renamed to <link>.pre-cicd-<time>, never deleted.
# Called only once current/web exists, so the site is never left pointing at nothing.
ensure_web_link() {
  [[ -d "$GC_ROOT/current/web" ]] || return 1
  if [[ ! -L "$GC_WEB_LINK" && -e "$GC_WEB_LINK" ]]; then
    local moved="$GC_WEB_LINK.pre-cicd-$(date -u +%Y%m%d%H%M%S)"
    sudo mv "$GC_WEB_LINK" "$moved"
    log "Đã đổi tên thư mục web cũ thành $moved"
  fi
  sudo mkdir -p "$(dirname "$GC_WEB_LINK")"
  sudo ln -sfn "$GC_ROOT/current/web" "$GC_WEB_LINK"
}

# Recreates the PM2 app from the ecosystem file of the current release.
# delete+start (not restart) so a changed cwd or env is always picked up.
# 9>&- : the PM2 daemon outlives this script and must not inherit the lock file descriptor,
# or the next deploy would find the lock held forever.
start_app() {
  require_commands pm2
  pm2 delete "$GC_APP_NAME" >/dev/null 2>&1 9>&- || true
  pm2 start "$GC_ROOT/current/deploy/pm2/ecosystem.config.cjs" >/dev/null 9>&-
  pm2 save >/dev/null 9>&-
}

show_app_logs() {
  pm2 logs "$GC_APP_NAME" --lines 30 --nostream 2>&1 | tail -n 40 || true
}
