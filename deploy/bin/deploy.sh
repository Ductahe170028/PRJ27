#!/usr/bin/env bash
# Installs one release built by CI and switches the running app to it.
#
#   deploy.sh <release.tar.gz | s3://bucket/key.tar.gz> <release-id> [sha256]
#
# Run as the app user (ubuntu), not root:  sudo -u ubuntu -H /opt/gamecreator/bin/deploy.sh ...
#
# Order matters: everything that can fail without touching production happens first
# (download, checksum, npm ci, a trial start on another port). Only then the symlink
# flips. If the new release does not answer /api/health, the old one is restored.
set -euo pipefail
# shellcheck source=lib.sh
. "$(dirname "$(readlink -f "${BASH_SOURCE[0]}")")/lib.sh"

# Global (not local) because the EXIT trap runs after main() has returned.
tmp=""; staging=""; cand_pid=""
cleanup() {
  [[ -z "$cand_pid" ]] || kill "$cand_pid" 2>/dev/null || true
  [[ -z "$tmp" ]] || rm -rf "$tmp"
  [[ -z "$staging" ]] || rm -rf "$staging"
}
trap cleanup EXIT

main() {
  local src="${1:-}" id="${2:-}" sha256="${3:-}"
  [[ -n "$src" && -n "$id" ]] || die "Cách dùng: deploy.sh <release.tar.gz|s3://...> <release-id> [sha256]"
  [[ "$id" =~ ^[A-Za-z0-9._-]+$ ]] || die "release-id chỉ gồm chữ, số, dấu chấm, gạch dưới, gạch ngang."

  require_not_root
  require_commands node npm pm2 curl tar flock sha256sum
  require_node_22
  acquire_lock

  [[ -f "$GC_ROOT/shared/api.env" ]] || die "Chưa có $GC_ROOT/shared/api.env. Chạy bootstrap.sh trước (xem deploy/CICD.md)."
  local release="$GC_ROOT/releases/$id"
  staging="$GC_ROOT/releases/.staging-$id"
  [[ ! -e "$release" ]] || die "Release $id đã tồn tại."
  mkdir -p "$GC_ROOT/releases" "$GC_ROOT/bin"
  tmp="$(mktemp -d)"

  # 1. Download and verify.
  log "Lấy gói release: $src"
  case "$src" in
    s3://*) require_commands aws; aws s3 cp --only-show-errors "$src" "$tmp/release.tar.gz" ;;
    *) [[ -f "$src" ]] || die "Không thấy file $src"; cp "$src" "$tmp/release.tar.gz" ;;
  esac
  if [[ -n "$sha256" ]]; then
    echo "$sha256  $tmp/release.tar.gz" | sha256sum -c --quiet - || die "Sai sha256: gói release bị hỏng hoặc bị thay."
    log "sha256 khớp."
  fi

  # 2. Unpack and install runtime dependencies only (no typescript, vite, phaser...).
  rm -rf "$staging"; mkdir -p "$staging"
  tar -xzf "$tmp/release.tar.gz" -C "$staging" --no-same-owner
  local f
  for f in apps/api/dist/server.js apps/api/dist/shooter/compile-worker.mjs web/index.html web/runtime/game.js \
           packages/contracts/dist/index.js deploy/pm2/ecosystem.config.cjs deploy/bin/deploy.sh package-lock.json; do
    [[ -e "$staging/$f" ]] || die "Gói release thiếu $f."
  done
  log "npm ci --omit=dev"
  ( cd "$staging" && npm ci --omit=dev --workspace=@game-creator/api --ignore-scripts --no-audit --no-fund --loglevel=error )
  ln -sfn "$GC_ROOT/shared/api.env" "$staging/apps/api/.env"

  # 3. Trial start on another port with the real env file. Production is untouched.
  local cand_port="${GC_CANDIDATE_PORT:-3099}"
  log "Chạy thử bản mới trên cổng $cand_port"
  ( cd "$staging/apps/api" && exec env NODE_ENV=production HOST=127.0.0.1 PORT="$cand_port" TRUST_PROXY=loopback \
      node dist/server.js >"$tmp/candidate.log" 2>&1 9>&- ) &
  cand_pid=$!
  if ! health_check "$cand_port"; then
    tail -n 20 "$tmp/candidate.log" >&2 || true
    die "Bản mới không khởi động được. Production chưa bị đổi."
  fi
  kill "$cand_pid" 2>/dev/null || true
  wait "$cand_pid" 2>/dev/null || true
  cand_pid=""

  # 4. Switch.
  mv -T "$staging" "$release"
  local old; old="$(link_target current)"
  set_link current "$release"
  log "current -> $id (trước đó: $([[ -n "$old" ]] && basename "$old" || echo không có))"

  if ! start_app || ! health_check; then
    log "Bản mới không qua health check. Đang quay về bản cũ."
    show_app_logs
    if [[ -n "$old" && -d "$old" ]]; then
      set_link current "$old"
      if start_app && health_check; then log "Đã quay về $(basename "$old")."; else log "CẢNH BÁO: bản cũ cũng không chạy. Xem pm2 logs."; fi
    fi
    die "Deploy $id thất bại."
  fi
  # Only now (the new API is healthy) does Nginx's web directory start following current/web.
  ensure_web_link || die "Release $id không có thư mục web."
  if [[ -n "$old" && -d "$old" && "$old" != "$release" ]]; then set_link previous "$old"; fi

  # 5. Keep the newest N releases plus current and previous.
  local cur prev all=() r i=0 count
  cur="$(basename "$(link_target current)")"; prev="$(basename "$(link_target previous)")"
  while IFS= read -r r; do all+=("$r"); done < <(ls -1 "$GC_ROOT/releases" | grep -v '^\.' | sort)
  count=${#all[@]}
  for r in "${all[@]}"; do
    i=$((i + 1))
    (( count - i < GC_KEEP_RELEASES )) && continue
    [[ "$r" == "$cur" || "$r" == "$prev" ]] && continue
    rm -rf "${GC_ROOT:?}/releases/$r"; log "Xóa release cũ $r"
  done

  printf '%s deploy %s\n' "$(date -u +%FT%TZ)" "$id" >> "$GC_ROOT/deploy.log"
  log "Xong. Đang chạy release $id."

  # 6. The scripts travel with the release; the installed copies are refreshed last.
  install -m 755 "$release"/deploy/bin/*.sh "$GC_ROOT/bin/"
}

main "$@"
exit 0
