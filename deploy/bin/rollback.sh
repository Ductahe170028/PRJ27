#!/usr/bin/env bash
# Switches the running app to another release that is still on disk.
#
#   rollback.sh               go back to the previous release
#   rollback.sh <release-id>  go to a specific release (ls /opt/gamecreator/releases)
#   rollback.sh --restart     restart the current release (e.g. after editing api.env or a restore)
#
# Run as the app user:  sudo -u ubuntu -H /opt/gamecreator/bin/rollback.sh
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib.sh"

main() {
  local arg="${1:-}" target
  require_not_root
  require_commands node pm2 curl flock
  acquire_lock

  case "$arg" in
    "")        target="$(link_target previous)"; [[ -n "$target" ]] || die "Chưa có bản trước để quay về." ;;
    --restart) target="$(link_target current)";  [[ -n "$target" ]] || die "Chưa có release nào đang chạy." ;;
    *)         [[ "$arg" =~ ^[A-Za-z0-9._-]+$ ]] || die "release-id không hợp lệ."
               target="$GC_ROOT/releases/$arg" ;;
  esac
  [[ -d "$target" ]] || die "Không thấy release $target"

  local old; old="$(link_target current)"
  log "current: $(basename "${old:-none}") -> $(basename "$target")"
  set_link current "$target"
  if ! start_app || ! health_check; then
    show_app_logs
    if [[ -n "$old" && -d "$old" && "$old" != "$target" ]]; then
      set_link current "$old"
      start_app && health_check && log "Đã trả về $(basename "$old")." || true
    fi
    die "Không chạy được release $(basename "$target")."
  fi
  # Swap, so running rollback.sh twice goes back to where you started.
  if [[ -n "$old" && -d "$old" && "$old" != "$target" ]]; then set_link previous "$old"; fi
  printf '%s rollback %s\n' "$(date -u +%FT%TZ)" "$(basename "$target")" >> "$GC_ROOT/deploy.log"
  log "Xong. Đang chạy release $(basename "$target")."
}

main "$@"
exit 0
