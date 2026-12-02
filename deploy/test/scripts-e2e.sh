#!/usr/bin/env bash
# End-to-end test of deploy/bin/*.sh on a real Linux (Debian) with real pm2, symlinks, flock and users.
# It is NOT part of `npm test` (needs Docker). Run it after changing anything in deploy/bin/:
#
#   npm run build
#   docker run --rm -v "${PWD}:/repo:ro" node:22-bookworm bash /repo/deploy/test/scripts-e2e.sh
#
# Inside the container it packages the release exactly like .github/workflows/deploy.yml, installs a fake
# "old deployment", then runs bootstrap, deploys, prune, rollback, failure paths, backup and restore.
# AWS is replaced by a stub that copies files, so no AWS account or network access to AWS is used.
set -uo pipefail
mkdir -p /e2e/stage/apps/api /e2e/stage/apps/web /e2e/stage/packages/contracts
cd /repo
cp package.json package-lock.json /e2e/stage/
cp apps/api/package.json /e2e/stage/apps/api/ && cp -r apps/api/dist /e2e/stage/apps/api/dist
cp apps/web/package.json /e2e/stage/apps/web/ && cp -r apps/web/dist /e2e/stage/web
cp packages/contracts/package.json /e2e/stage/packages/contracts/ && cp -r packages/contracts/dist /e2e/stage/packages/contracts/dist
cp -r deploy /e2e/stage/deploy && echo "test abc" > /e2e/stage/REVISION
tar -czf /e2e/release.tar.gz -C /e2e/stage .
sha256sum /e2e/release.tar.gz | cut -d' ' -f1 > /e2e/release.sha256
cd /
PASS=0; FAIL=0
ok()   { echo "  PASS: $*"; PASS=$((PASS+1)); }
bad()  { echo "  FAIL: $*"; FAIL=$((FAIL+1)); }
check(){ local d="$1"; shift; if "$@" >/dev/null 2>&1; then ok "$d"; else bad "$d"; fi; }
checkfail(){ local d="$1"; shift; if "$@" >/dev/null 2>&1; then bad "$d (expected failure)"; else ok "$d"; fi; }
as_ubuntu() { runuser -u ubuntu -- env HOME=/home/ubuntu "$@"; }

echo "== setup =="
apt-get update -qq >/dev/null && apt-get install -y -qq sudo cron >/dev/null 2>&1
npm i -g pm2 >/dev/null 2>&1
useradd -m -s /bin/bash ubuntu
echo 'ubuntu ALL=(ALL) NOPASSWD:ALL' > /etc/sudoers.d/ubuntu
mkdir -p /var/www /fakes3/bkt/releases /opt/repo
cp -r /e2e/stage/. /opt/repo/ && chown -R ubuntu:ubuntu /opt/repo
cat > /usr/local/bin/aws <<'EOF'
#!/usr/bin/env bash
args=(); skip=0
for a in "$@"; do
  if (( skip )); then skip=0; continue; fi
  case "$a" in s3|cp) continue ;; --sse) skip=1; continue ;; --*) continue ;; esac
  args+=("$a")
done
map() { case "$1" in s3://*) echo "/fakes3/${1#s3://}" ;; *) echo "$1" ;; esac; }
src="$(map "${args[0]}")"; dst="$(map "${args[1]}")"
mkdir -p "$(dirname "$dst")"; cp "$src" "$dst"
EOF
chmod +x /usr/local/bin/aws
# fake "old deployment": real web dir + api.env with a marker
mkdir -p /var/www/gamecreator && echo old > /var/www/gamecreator/index.html
mkdir -p /home/ubuntu/PRJ27/apps/api && echo 'GROQ_API_KEY=fake-secret-1' > /home/ubuntu/PRJ27/apps/api/.env && chown -R ubuntu:ubuntu /home/ubuntu/PRJ27
# fake nginx pieces so backup has something to save
mkdir -p /etc/nginx/sites-available /etc/letsencrypt/live/x /etc/letsencrypt/archive/x
echo conf > /etc/nginx/sites-available/gamecreator.conf; echo 'friends:hash' > /etc/nginx/.htpasswd-gamecreator
echo cert > /etc/letsencrypt/archive/x/privkey1.pem; ln -s ../../archive/x/privkey1.pem /etc/letsencrypt/live/x/privkey.pem
cp /e2e/release.tar.gz /fakes3/bkt/releases/r1.tar.gz
SHA="$(cat /e2e/release.sha256)"

echo "== bootstrap =="
as_ubuntu bash /opt/repo/deploy/bin/bootstrap.sh --env-from /home/ubuntu/PRJ27/apps/api/.env 2>&1 | tail -n 8
check "scripts installed" test -x /opt/gamecreator/bin/deploy.sh
check "api.env copied with mode 600" test "$(stat -c %a /opt/gamecreator/shared/api.env)" = 600
check "web dir untouched by bootstrap: old site keeps working before the first deploy" bash -c 'test ! -L /var/www/gamecreator && grep -qx old /var/www/gamecreator/index.html'
check "no web dir moved yet" bash -c '! ls -d /var/www/gamecreator.pre-cicd-* >/dev/null 2>&1'
check "cron file written" test -f /etc/cron.d/gamecreator-backup
as_ubuntu bash /opt/repo/deploy/bin/bootstrap.sh >/dev/null 2>&1; check "bootstrap is idempotent" test $? -eq 0

echo "== backup BEFORE the first deploy (real order: root creates the lock first) =="
/opt/gamecreator/bin/backup.sh >/dev/null 2>&1; check "first backup as root works" test $? -eq 0
check "lock file stays owned by the deploy user, not root" test "$(stat -c %U /opt/gamecreator/.lock)" = ubuntu
rm -f /opt/gamecreator/backups/*

echo "== deploy 1 (from S3, with sha256) =="
as_ubuntu /opt/gamecreator/bin/deploy.sh s3://bkt/releases/r1.tar.gz r1 "$SHA" 2>&1 | tail -n 12
check "current -> r1" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r1
check "api answers health on 3001" bash -c 'curl -fsS http://127.0.0.1:3001/api/health | grep -q "\"status\":\"ok\""'
check "old web dir kept under new name after the first deploy" bash -c 'ls -d /var/www/gamecreator.pre-cicd-* >/dev/null'
check "web link is a symlink after the first deploy" test -L /var/www/gamecreator
check "web is served through the link" test -f /var/www/gamecreator/index.html
check "web link serves the new build (not the old placeholder)" bash -c '! grep -qx old /var/www/gamecreator/index.html'
check "api.env reachable from the release" test -r /opt/gamecreator/releases/r1/apps/api/.env
check "runs as ubuntu, not root" bash -c 'ps -eo user:20,args | grep "[d]ist/server.js" | grep -q "^ubuntu"'
check "typescript NOT installed on the server" test ! -e /opt/gamecreator/releases/r1/node_modules/typescript
check "lock is free after deploy (pm2 daemon did not inherit it)" as_ubuntu flock -n /opt/gamecreator/.lock true
check "previous link absent on first deploy" test ! -e /opt/gamecreator/previous

echo "== deploy 2, and prune =="
cp /e2e/release.tar.gz /fakes3/bkt/releases/r2.tar.gz
as_ubuntu /opt/gamecreator/bin/deploy.sh s3://bkt/releases/r2.tar.gz r2 2>&1 | tail -n 3
check "current -> r2" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r2
check "previous -> r1" test "$(readlink -f /opt/gamecreator/previous)" = /opt/gamecreator/releases/r1
for n in r3 r4 r5 r6 r7; do as_ubuntu /opt/gamecreator/bin/deploy.sh /e2e/release.tar.gz "$n" >/dev/null 2>&1; done
check "only newest 5 releases kept (+current/previous)" test "$(ls -1 /opt/gamecreator/releases | wc -l)" -eq 5
check "r1 pruned" test ! -e /opt/gamecreator/releases/r1

echo "== rollback =="
as_ubuntu /opt/gamecreator/bin/rollback.sh 2>&1 | tail -n 2
check "rollback -> r6" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r6
check "health ok after rollback" bash -c 'curl -fsS http://127.0.0.1:3001/api/health | grep -q ok'
as_ubuntu /opt/gamecreator/bin/rollback.sh >/dev/null 2>&1
check "second rollback swaps back -> r7" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r7
checkfail "rollback to unknown id fails" as_ubuntu /opt/gamecreator/bin/rollback.sh nope

echo "== failure paths: production must stay on r7 =="
checkfail "wrong sha256 refused" as_ubuntu /opt/gamecreator/bin/deploy.sh /e2e/release.tar.gz bad1 deadbeef
# broken release: server.js throws at start
mkdir -p /tmp/broken && cd /tmp/broken && rm -rf ./* && tar -xzf /e2e/release.tar.gz && echo 'throw new Error("boom")' > apps/api/dist/server.js
tar -czf /tmp/broken.tar.gz -C /tmp/broken . && cd /
checkfail "release that crashes on start is refused" as_ubuntu /opt/gamecreator/bin/deploy.sh /tmp/broken.tar.gz bad2
# release missing a required file
cd /tmp/broken && rm -rf ./* && tar -xzf /e2e/release.tar.gz && rm web/runtime/game.js && tar -czf /tmp/incomplete.tar.gz -C /tmp/broken . && cd /
checkfail "incomplete release is refused" as_ubuntu /opt/gamecreator/bin/deploy.sh /tmp/incomplete.tar.gz bad3
check "still on r7 after failures" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r7
check "api still healthy" bash -c 'curl -fsS http://127.0.0.1:3001/api/health | grep -q ok'
check "no leftover staging dirs" bash -c '! ls -a /opt/gamecreator/releases | grep -q staging'
checkfail "refuses to run as root" /opt/gamecreator/bin/deploy.sh /e2e/release.tar.gz r9
# release that passes the trial run (port 3099) but dies on the production port: auto-rollback must kick in
cd /tmp/broken && rm -rf ./* && tar -xzf /e2e/release.tar.gz && sed -i "1i if (process.env.PORT === '3001') process.exit(1);" apps/api/dist/server.js && tar -czf /tmp/prodonly.tar.gz -C /tmp/broken . && cd /
checkfail "release failing only in production is reported as failed" as_ubuntu /opt/gamecreator/bin/deploy.sh /tmp/prodonly.tar.gz bad4
check "auto-rollback: current is r7 again" test "$(readlink -f /opt/gamecreator/current)" = /opt/gamecreator/releases/r7
check "auto-rollback: api healthy again" bash -c 'curl -fsS http://127.0.0.1:3001/api/health | grep -q ok'
check "lock free after failed deploy" as_ubuntu flock -n /opt/gamecreator/.lock true

echo "== backup =="
echo 'GC_BACKUP_S3=s3://bkt/backups' >> /opt/gamecreator/shared/backup.env
/opt/gamecreator/bin/backup.sh 2>&1 | tail -n 4
B="$(ls -1t /opt/gamecreator/backups/gamecreator-*.tar.gz | head -n1)"
check "archive exists, mode 600" test "$(stat -c %a "$B")" = 600
check "backups dir is 700" test "$(stat -c %a /opt/gamecreator/backups)" = 700
check "uploaded to fake S3" test -f "/fakes3/bkt/backups/$(basename "$B")"
check "archive holds api.env, htpasswd, conf and letsencrypt (with symlink)" bash -c "tar -tzvf $B | grep -q 'opt/gamecreator/shared/api.env' && tar -tzvf $B | grep -q 'etc/nginx/.htpasswd-gamecreator' && tar -tzvf $B | grep -q 'sites-available/gamecreator.conf' && tar -tzvf $B | grep -q 'live/x/privkey.pem -> '"
check "manifest names the release" bash -c "tar -xzOf $B MANIFEST.txt | grep -q 'release=r7'"
check "archive has no code or node_modules" bash -c "! tar -tzf $B | grep -qE 'node_modules|dist/'"
checkfail "backup refuses non-root" as_ubuntu /opt/gamecreator/bin/backup.sh
cp "$B" /tmp/first.tar.gz; cp "$B.sha256" /tmp/first.tar.gz.sha256
for i in $(seq 1 16); do sleep 1; /opt/gamecreator/bin/backup.sh keep$i >/dev/null 2>&1; done
check "local retention keeps 14" test "$(ls -1 /opt/gamecreator/backups/gamecreator-*.tar.gz | wc -l)" -eq 14

B=/tmp/first.tar.gz
echo "== disaster: lose secrets, then restore =="
echo 'GROQ_API_KEY=CHANGED' > /opt/gamecreator/shared/api.env
rm -f /etc/nginx/.htpasswd-gamecreator; rm -rf /etc/letsencrypt/live /etc/letsencrypt/archive
sleep 1; /opt/gamecreator/bin/backup.sh good-state >/dev/null 2>&1   # not used; just exercises tags
restore_out="$(/opt/gamecreator/bin/restore.sh "$B" 2>&1)"; echo "$restore_out" | tail -n 3
check "dry-run changes nothing" grep -q CHANGED /opt/gamecreator/shared/api.env
check "dry-run says so" bash -c "echo '$restore_out' | grep -q 'dry-run'"
/opt/gamecreator/bin/restore.sh "$B" --apply 2>&1 | tail -n 12
check "api.env restored" grep -q fake-secret-1 /opt/gamecreator/shared/api.env
check "api.env owner/mode" test "$(stat -c '%U %a' /opt/gamecreator/shared/api.env)" = "ubuntu 600"
check "htpasswd restored" test -f /etc/nginx/.htpasswd-gamecreator
check "letsencrypt symlink restored as symlink" test -L /etc/letsencrypt/live/x/privkey.pem
check "letsencrypt target readable" test "$(cat /etc/letsencrypt/live/x/privkey.pem)" = cert
check "pre-restore backup created" bash -c 'ls /opt/gamecreator/backups/*pre-restore*.tar.gz'
check "app restarted and healthy after restore" bash -c 'curl -fsS http://127.0.0.1:3001/api/health | grep -q ok'
check "restore from fake S3 URL (dry run)" bash -c "/opt/gamecreator/bin/restore.sh s3://bkt/backups/$(ls /fakes3/bkt/backups | grep tar.gz | head -n1) | grep -q MANIFEST"
checkfail "corrupt archive refused" bash -c "head -c 200 $B > /tmp/corrupt.tar.gz && /opt/gamecreator/bin/restore.sh /tmp/corrupt.tar.gz"
# archive with a hostile extra path must not be restored
mkdir -p /tmp/evil/etc/cron.d /tmp/evil/opt/gamecreator/shared && echo x > /tmp/evil/etc/cron.d/evil && echo 'A=1' > /tmp/evil/opt/gamecreator/shared/api.env && echo m > /tmp/evil/MANIFEST.txt
tar -czf /tmp/evil.tar.gz -C /tmp/evil . 
/opt/gamecreator/bin/restore.sh /tmp/evil.tar.gz --apply >/dev/null 2>&1
check "unknown paths in an archive are ignored" test ! -e /etc/cron.d/evil

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
