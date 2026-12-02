# CI/CD, backup và restore cho GameCreator trên EC2

Tài liệu này đi từng bước. Bạn không cần nhớ trạng thái cũ của EC2: mỗi bước có **lệnh kiểm tra** để biết đã xong chưa. Đọc [README.md](README.md) (runbook Nginx, TLS, Security Group) cho phần hạ tầng; tài liệu này chỉ thay **cách cập nhật code** (thay cho `git pull` + build trên máy chủ, mục C.2, H, L.1, L.3 của README) và thêm backup/restore.

**Trạng thái kiểm chứng (trung thực):**

| Thành phần | Đã kiểm chứng thế nào |
| --- | --- |
| `deploy/bin/*.sh` (bootstrap, deploy, rollback, backup, restore) | Chạy thật trong Linux (Debian + pm2 + user `ubuntu` + symlink + flock) bằng `deploy/test/scripts-e2e.sh`: 56/56 kiểm tra đạt, gồm cả đường lỗi và tự rollback. AWS được thay bằng stub |
| `.github/workflows/*.yml`, chính sách IAM bên dưới | **Chưa chạy** (không có quyền vào AWS/GitHub của bạn). Phải thử ở bước 5 và 6 |
| Bản chạy trên EC2 thật | **Chưa**. Bước 4 đến 6 chính là lần chạy đầu tiên |

## 1. Cách nó chạy

```
git push main ──> GitHub Actions: lint, typecheck, test, build
                        │ (chỉ khi đạt)
                        ▼
                 đóng gói release.tar.gz ──> S3 (releases/)
                        │
                        ▼  AWS SSM (không SSH, không mở cổng nào)
        EC2: /opt/gamecreator/bin/deploy.sh
              1. tải từ S3, kiểm sha256
              2. npm ci --omit=dev (chỉ thư viện chạy thật)
              3. chạy thử bản mới trên cổng 3099 với api.env thật
              4. đổi symlink current -> bản mới, chạy lại PM2
              5. /api/health lỗi? tự quay về bản cũ
```

Trên EC2:

```
/opt/gamecreator/
  bin/          script (tự cập nhật sau mỗi lần deploy)
  releases/     5 release gần nhất, mỗi cái một thư mục
  current  ->   release đang chạy        previous -> release trước đó
  shared/api.env    khóa API (bí mật, quyền 600, KHÔNG nằm trong release)
  backups/      file backup (quyền 700)
/var/www/gamecreator -> /opt/gamecreator/current/web      Nginx phục vụ thư mục này
```

Vì sao SSM chứ không SSH: README yêu cầu cổng 22 chỉ mở cho IP admin, nên máy chạy của GitHub không SSH vào được. SSM đi **ra** từ EC2 qua HTTPS (443 outbound), không cần mở cổng vào nào, và GitHub đăng nhập AWS bằng access key của một IAM user riêng chỉ có quyền tối thiểu (tài khoản gói free không tạo được OIDC; có OIDC thì nên dùng thay cho khóa lâu dài).

> **Bảo mật quan trọng:** ai đẩy được code lên `main` là chạy được lệnh trên server (quyền `ubuntu`, có sudo). Vì vậy: bật bảo vệ nhánh `main` (bắt buộc Pull Request), và giới hạn environment `production` chỉ cho nhánh `main` (bước 4).

## 2. Kiểm tra EC2 hiện tại (vài phút)

Đăng nhập EC2 như bạn vẫn làm (SSH hoặc EC2 Instance Connect) và chạy:

```bash
node -v; npm -v; pm2 -v; nginx -v                       # Node >= 22
pm2 status                                              # gamecreator-api có online không? (bản cũ)
curl -s http://127.0.0.1:3001/api/health                # {"status":"ok",...}
ls /home/ubuntu/PRJ27/apps/api/.env                     # file khóa cũ (KHÔNG in nội dung ra)
systemctl is-enabled pm2-ubuntu                         # enabled: PM2 tự chạy sau reboot. Chưa: README mục G.3
sudo -n true && echo "sudo OK"                          # bootstrap cần sudo không hỏi mật khẩu
readlink -f "$(command -v node)" "$(command -v pm2)"    # nếu nằm trong /home/ubuntu/.nvm thì vẫn chạy được (script tự nạp nvm)
```

Bản cũ vẫn chạy bình thường tới khi deploy đầu tiên thành công. Không có bước nào ở dưới tắt nó trước.

## 3. Chuẩn bị AWS (làm một lần, trong AWS Console)

Chọn đúng **Region** của instance (xem góc trên bên phải của trang EC2), dùng cùng Region cho mọi thứ dưới đây. Thay `BUCKET`, `ACCOUNT`, `REGION`, `INSTANCE_ID` bằng giá trị thật.

### 3.1 S3 bucket (chứa release và backup)

S3 → Create bucket: tên duy nhất, **Block all public access = bật**, Default encryption = SSE-S3 (mặc định), nên bật Versioning. Ghi lại tên bucket.

Sau đó vào bucket → Management → Create lifecycle rule (tiết kiệm tiền): prefix `releases/` hết hạn sau 90 ngày; prefix `backups/` hết hạn sau 60 ngày.

### 3.2 Cho EC2 quyền dùng SSM và S3

IAM → Roles → Create role → AWS service → EC2. Gắn policy có sẵn **AmazonSSMManagedInstanceCore**, rồi thêm inline policy:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:GetObject", "Resource": "arn:aws:s3:::BUCKET/releases/*" },
    { "Effect": "Allow", "Action": ["s3:PutObject", "s3:GetObject"], "Resource": "arn:aws:s3:::BUCKET/backups/*" },
    { "Effect": "Allow", "Action": "s3:ListBucket", "Resource": "arn:aws:s3:::BUCKET",
      "Condition": { "StringLike": { "s3:prefix": ["backups/*"] } } }
  ]
}
```

Đặt tên role, ví dụ `gamecreator-ec2`. Gắn vào instance: EC2 → chọn instance → Actions → Security → **Modify IAM role** (nếu instance đã có role, thêm hai policy trên vào role đó).

Kiểm tra (trên EC2). Snap `amazon-ssm-agent` thường có sẵn trên Ubuntu của AWS:

```bash
sudo snap list amazon-ssm-agent                     # phải có dòng này
sudo snap restart amazon-ssm-agent                  # để nó nhận role vừa gắn
sudo snap services amazon-ssm-agent                 # active
```

Trong Console: Systems Manager → Fleet Manager → Managed nodes: instance phải hiện **Online** (có thể mất vài phút). Chưa Online thì xem mục 9. Instance cần đường ra Internet (cổng 443) để SSM hoạt động.

### 3.3 Cho GitHub quyền deploy (IAM user riêng + access key)

Tài khoản AWS gói free không tạo được OIDC provider (console đòi nâng cấp tài khoản), nên GitHub đăng nhập bằng access key của một IAM user **chỉ dùng cho việc này** và chỉ có quyền tối thiểu. Nếu sau này tài khoản có OIDC, nên chuyển sang role + OIDC để khỏi giữ khóa lâu dài.

1. IAM → Users → Create user, tên `gamecreator-github-deploy`. **Không** bật quyền đăng nhập Console. Ở bước quyền chọn *Attach policies directly* rồi bỏ qua (không gắn gì), tạo user xong thì mở user đó.
2. Tab **Permissions** → Add permissions → Create inline policy → JSON, dán policy này (chỉ đủ để upload release và gọi SSM tới đúng một instance), đặt tên `gamecreator-deploy`:

```json
{
  "Version": "2012-10-17",
  "Statement": [
    { "Effect": "Allow", "Action": "s3:PutObject", "Resource": "arn:aws:s3:::BUCKET/releases/*" },
    { "Effect": "Allow", "Action": "ssm:SendCommand",
      "Resource": [ "arn:aws:ssm:REGION::document/AWS-RunShellScript",
                    "arn:aws:ec2:REGION:ACCOUNT:instance/INSTANCE_ID" ] },
    { "Effect": "Allow", "Action": "ssm:GetCommandInvocation", "Resource": "*" }
  ]
}
```

3. Tab **Security credentials** → Create access key → use case *Application running outside AWS* → tạo. Console chỉ hiện **Secret access key một lần duy nhất**: dán thẳng vào GitHub Secrets (mục 4.3) rồi đóng trang. Không gửi khóa cho ai, không lưu vào chat, file hay repo. Nếu lộ hoặc nghi ngờ: IAM → user → access key → Deactivate rồi Delete, tạo khóa mới.

## 4. Đưa code lên GitHub, cài trên EC2, cấu hình GitHub

### 4.1 Đẩy các file mới lên một nhánh (chưa merge vào `main`)

Các file mới (`.github/`, `deploy/bin`, `deploy/pm2`, `deploy/test`, `deploy/CICD.md`, `.gitattributes`) chưa được commit. **Đừng push thẳng vào `main`**: push vào `main` chạy workflow Deploy ngay, và nếu AWS chưa sẵn sàng thì bước deploy báo lỗi (bản đang chạy trên EC2 không bị ảnh hưởng, nhưng rối). Đẩy lên nhánh riêng:

```powershell
git switch -c ci-cd
git add .github .gitattributes deploy apps/api/test/deploy-config.test.ts README.md
git commit -m "ci: GitHub Actions CI, SSM deploy with rollback, backup and restore"
git push -u origin ci-cd
```

Mở Pull Request từ `ci-cd` vào `main` trên GitHub. Workflow **CI** chạy (lint, typecheck, test, build, e2e): chờ nó xanh, nhưng **chưa merge**.

### 4.2 Cài AWS CLI và chạy bootstrap (trên EC2, bằng `ubuntu`)

```bash
sudo snap install aws-cli --classic
aws sts get-caller-identity                         # phải hiện assumed-role/gamecreator-ec2 (role của EC2)
echo ok > /tmp/t.txt && aws s3 cp /tmp/t.txt s3://BUCKET/backups/t.txt && aws s3 cp s3://BUCKET/backups/t.txt -   # in "ok"

cd /home/ubuntu/PRJ27
git status --short                                  # phải rỗng; nếu không, dừng lại và xem file nào bị sửa
git fetch origin && git switch ci-cd                # lấy deploy/bin từ nhánh vừa đẩy (sau khi merge: git switch main && git pull)
bash deploy/bin/bootstrap.sh --env-from /home/ubuntu/PRJ27/apps/api/.env
```

`bootstrap.sh` an toàn khi chạy lại, không xóa gì: tạo `/opt/gamecreator`, chép khóa API từ `.env` cũ sang `shared/api.env` (quyền 600, không in ra), và đặt backup hằng ngày. Nó **không đụng** vào `/var/www/gamecreator`: web đang chạy vẫn phục vụ bình thường. Chỉ khi deploy đầu tiên chạy xong và API mới đã qua health check, `deploy.sh` mới đổi tên thư mục web cũ thành `/var/www/gamecreator.pre-cicd-<giờ>` (giữ lại, không xóa) và tạo symlink tới `current/web`. Kiểm tra:

```bash
ls -ld /opt/gamecreator/shared/api.env /var/www/gamecreator /etc/cron.d/gamecreator-backup
```

Đặt nơi upload backup (không phải bí mật), rồi thử backup ngay:

```bash
echo 'GC_BACKUP_S3=s3://BUCKET/backups' | tee -a /opt/gamecreator/shared/backup.env
sudo /opt/gamecreator/bin/backup.sh                 # phải in "Đã tải lên s3://..."
aws s3 ls s3://BUCKET/backups/
```

### 4.3 Cấu hình GitHub

Trong repo trên GitHub:

1. **Settings → Environments → New environment** tên đúng `production`. Nên bật *Deployment branches and tags* chỉ cho `main`. Tùy chọn: *Required reviewers* (bạn tự duyệt mỗi lần deploy).
2. Trong environment đó, thêm hai **Environment secrets** (nhạy cảm, GitHub che giá trị trong log):

| Tên | Giá trị |
| --- | --- |
| `AWS_ACCESS_KEY_ID` | Access key ID của user `gamecreator-github-deploy` (3.3) |
| `AWS_SECRET_ACCESS_KEY` | Secret access key của user đó |

Rồi thêm **Environment variables** (không nhạy cảm):

| Tên | Giá trị |
| --- | --- |
| `AWS_REGION` | Region của instance, ví dụ `ap-southeast-2` |
| `DEPLOY_BUCKET` | Tên bucket ở 3.1 |
| `EC2_INSTANCE_ID` | `i-...` (EC2 → Instances) |

3. **Settings → Branches → Add rule** cho `main`: Require a pull request before merging, và Require status checks (`lint, typecheck, test, build` và `browser tests (Playwright)` của workflow CI).
## 5. Deploy lần đầu và kiểm tra

Merge Pull Request `ci-cd` vào `main` (hoặc Actions → **Deploy** → Run workflow). Theo dõi trong tab Actions: `verify` rồi `deploy`; bước *Run deploy.sh on the instance (SSM)* in toàn bộ log của `deploy.sh`. Dấu hiệu thành công: dòng `Xong. Đang chạy release <id>` và `Status: Success`.

Kiểm tra trên EC2:

```bash
readlink -f /opt/gamecreator/current                  # /opt/gamecreator/releases/<id>
cat /opt/gamecreator/deploy.log
pm2 status                                            # gamecreator-api online
curl -s http://127.0.0.1:3001/api/health
ss -ltnp | grep 3001                                  # 127.0.0.1:3001, không phải 0.0.0.0
ls /var/www/gamecreator/runtime/game.js               # web đã vào đúng chỗ
```

Rồi chạy tiếp các kiểm tra K.1 đến K.3 trong README nếu Nginx đã bật. Nếu muốn chắc PM2 sống sau reboot: `sudo reboot`, đăng nhập lại, `pm2 status` (README K.8).

Deploy lần đầu có một khoảng ngắt khoảng 1 đến 2 giây khi PM2 chuyển từ bản cũ sang bản mới. Các lần sau cũng vậy (chế độ fork, một instance).

## 6. Rollback

Hai cách, cả hai giữ 5 release gần nhất trên đĩa:

- **GitHub**: Actions → **Rollback** → Run workflow. Để trống = về bản ngay trước; hoặc nhập `release id` (xem bằng `ls /opt/gamecreator/releases`).
- **Trên EC2**: `sudo -u ubuntu -H /opt/gamecreator/bin/rollback.sh` (hoặc thêm id). Chạy lần nữa để quay lại bản vừa rời đi.

Release cũ hơn 5 bản: tải lại từ S3 bằng `/opt/gamecreator/bin/deploy.sh s3://BUCKET/releases/<id>.tar.gz <id-mới>` (tới khi lifecycle S3 xóa chúng, mặc định 90 ngày). Nginx và `api.env` không nằm trong release, nên rollback không đổi chúng.

Muốn deploy một commit cũ: tạo Pull Request revert rồi merge, hoặc Actions → Deploy → Run workflow trên nhánh bạn chọn (environment `production` phải cho phép nhánh đó).

## 7. Backup

**Trước hết: ứng dụng này không có cơ sở dữ liệu.** Code nằm trong git, mỗi release nằm trong S3, hạn mức AI chỉ ở trong RAM, và chẩn đoán ghi đĩa bị tắt ở production. Nên "backup" ở đây là các file chỉ tồn tại trên server, nhỏ nhưng mất là phiền:

| File | Vì sao quan trọng |
| --- | --- |
| `/opt/gamecreator/shared/api.env` | Khóa Gemini/Groq và hạn mức. Mất là phải tạo lại khóa |
| `/etc/nginx/.htpasswd-gamecreator` | Mật khẩu của site |
| `/etc/nginx/sites-available/gamecreator.conf` | Bản Nginx đã sửa domain và đường dẫn chứng chỉ |
| `/etc/letsencrypt` | Chứng chỉ TLS, khóa riêng, tài khoản certbot (cấp lại được nhưng bị giới hạn tần suất) |

`backup.sh` gói các file trên vào `gamecreator-<giờ UTC>.tar.gz` (quyền 600, thư mục 700), kiểm tra file nén, ghi `.sha256`, tải lên S3 (mã hóa), giữ 14 bản gần nhất trên máy. Chạy tự động mỗi ngày lúc 03:17 UTC (10:17 giờ Việt Nam) qua `/etc/cron.d/gamecreator-backup`; log ở `/var/log/gamecreator-backup.log`.

```bash
sudo /opt/gamecreator/bin/backup.sh               # chạy tay
sudo /opt/gamecreator/bin/backup.sh truoc-khi-doi-mk   # kèm nhãn
ls -lh /opt/gamecreator/backups/ ; aws s3 ls s3://BUCKET/backups/
tail /var/log/gamecreator-backup.log              # sau ngày đầu tiên, xem cron có chạy không
```

File backup chứa **bí mật** (khóa API, khóa riêng TLS): đừng tải về máy cá nhân hay gửi qua chat; bucket phải chặn truy cập công khai (3.1).

**Backup thứ hai, cho cả máy: EBS snapshot.** Nó lưu cả hệ điều hành, Nginx, unit systemd của PM2, hữu ích khi hỏng máy hoặc lỡ tay xóa. EC2 → Elastic Block Store → **Lifecycle Manager** → Create lifecycle policy → *EBS snapshot policy*: đích là volume của instance (chọn theo tag), mỗi ngày một snapshot, giữ 7 bản. Chi phí nhỏ với ổ 20 GB.

## 8. Restore

`restore.sh` mặc định **chỉ xem**, không đổi gì. Chỉ khi thêm `--apply` mới khôi phục, và nó luôn tạo một backup `pre-restore` của trạng thái hiện tại trước. Nó chỉ chép lại đúng bốn nhóm file ở mục 7, bất kể archive chứa gì khác.

### 8.1 Diễn tập (nên làm ngay sau khi có backup đầu tiên)

```bash
sudo /opt/gamecreator/bin/restore.sh latest                      # xem manifest của bản mới nhất
sudo /opt/gamecreator/bin/restore.sh s3://BUCKET/backups/gamecreator-<giờ>.tar.gz   # xem bản trên S3
```

Phải in được `MANIFEST` và dòng `Chế độ xem (dry-run)`. Backup chưa từng được thử khôi phục thì chưa thể coi là backup.

### 8.2 Khôi phục trên chính máy này (lỡ sửa hỏng `api.env`, mất `.htpasswd`...)

```bash
sudo /opt/gamecreator/bin/restore.sh latest --apply              # hoặc đường dẫn / s3://... cụ thể
```

Nó chép lại file với đúng chủ sở hữu và quyền, `nginx -t` rồi reload Nginx (nếu site đã bật), và restart ứng dụng bằng `rollback.sh --restart`.

### 8.3 Máy mới (máy cũ hỏng hẳn)

Nếu còn EBS snapshot thì dùng nó (tạo AMI từ snapshot, chạy instance, xong). Nếu không:

1. Chạy EC2 Ubuntu 24.04 mới; cài lại Node.js 22, PM2, Nginx, `apache2-utils`, `certbot` (README mục B). Gắn role `gamecreator-ec2` (3.2), `sudo snap install aws-cli --classic`.
2. Lấy script: `git clone https://github.com/Ductahe170028/PRJ27.git /home/ubuntu/PRJ27` rồi `bash /home/ubuntu/PRJ27/deploy/bin/bootstrap.sh`.
3. Khôi phục bí mật: `sudo /opt/gamecreator/bin/restore.sh s3://BUCKET/backups/<file> --apply`.
4. Chuyển Elastic IP sang máy mới (EC2 → Elastic IPs → Associate), và sửa biến `EC2_INSTANCE_ID` trong GitHub environment `production` thành id máy mới.
5. Deploy: Actions → Deploy → Run workflow.
6. Bật site Nginx (`sudo ln -sf /etc/nginx/sites-available/gamecreator.conf /etc/nginx/sites-enabled/`, `sudo nginx -t && sudo systemctl reload nginx`) và `pm2 startup` (README G.3).

## 9. Xử lý sự cố

| Triệu chứng | Nguyên nhân thường gặp | Cách xử lý |
| --- | --- | --- |
| Actions: `Credentials could not be loaded` hoặc `InvalidClientTokenId` / `SignatureDoesNotMatch` | Thiếu hoặc sai secret `AWS_ACCESS_KEY_ID` / `AWS_SECRET_ACCESS_KEY`, secret đặt ở repo thay vì environment `production`, hoặc khóa đã bị Deactivate | Settings → Environments → `production` → kiểm tra hai secret; nếu nghi sai thì tạo khóa mới (3.3) |
| Actions: `AccessDenied` ở `s3 cp` hoặc `ssm send-command` | Policy của user thiếu quyền, hoặc sai bucket / region / instance id | Đối chiếu policy ở 3.3 với biến `DEPLOY_BUCKET`, `AWS_REGION`, `EC2_INSTANCE_ID` |
| `InvalidInstanceId` hoặc instance không Online trong Fleet Manager | EC2 chưa gắn role (3.2), SSM agent chưa chạy, hoặc không có đường ra 443 | `sudo snap restart amazon-ssm-agent`, đợi vài phút; kiểm tra Security Group outbound |
| `AccessDeniedException ... ssm:SendCommand` | Policy ở 3.3 sai Region, account hoặc instance id | So lại ba giá trị trong ARN |
| `Chưa có .../shared/api.env` | Chưa chạy `bootstrap.sh` | Mục 4.2 |
| `Đang có một lần deploy/rollback khác chạy` | Lần deploy trước còn chạy | Chờ; kiểm tra `ps aux \| grep deploy.sh` |
| `Bản mới không khởi động được. Production chưa bị đổi.` | Release lỗi, hoặc `api.env` có giá trị sai (ví dụ `AI_*` ngoài khoảng) | Đọc 20 dòng log in ngay trên đó; sửa rồi push lại. Bản cũ vẫn đang chạy |
| `Bản mới không qua health check. Đang quay về bản cũ.` | Qua được thử nghiệm nhưng không chạy được với cấu hình PM2 (cổng 3001 bận bởi tiến trình khác?) | `ss -ltnp \| grep 3001`, `pm2 logs gamecreator-api --lines 50 --nostream` |
| `npm ci` lỗi trên EC2 | Không ra được npm registry, hoặc lockfile lệch | Kiểm tra mạng; lockfile phải khớp (CI đã chạy `npm ci` nên thường là mạng) |
| Lệnh `node`/`pm2` không thấy khi SSM chạy | Cài bằng nvm, môi trường không tương tác không nạp nvm | Script tự thử `~/.nvm/nvm.sh`; nếu vẫn lỗi, cài Node/PM2 vào `/usr/local` |

## 10. Giới hạn đã biết

- **Chưa có domain nghĩa là chưa có HTTPS, nên chưa mở site ra Internet theo README** (mục I.4). CI/CD vẫn chạy bình thường vì nó chỉ đưa code lên máy và kiểm `127.0.0.1:3001`. Khi có domain, làm mục I.5 của README (hoặc dùng dịch vụ như `13-238-144-236.sslip.io` như README mô tả).
- **Cấu hình Nginx không tự cập nhật.** Bản trong `/etc/nginx` là bản đã sửa tay; nếu `deploy/nginx/gamecreator.conf` đổi trong repo thì làm theo README I.5 bước 4. Lý do: tự ghi đè có thể làm site sập vì thiếu chứng chỉ.
- **Một instance, có ngắt quãng ngắn khi deploy** (xem mục 5). Hạn mức AI về 0 mỗi lần restart (README D.2).
- Backup chạy bằng cron của chính máy đó: máy chết đúng lúc thì mất bản mới nhất chưa kịp lên S3. Cần bản mới hơn thì chạy tay `backup.sh` trước thay đổi lớn.
- Script chạy bằng `ubuntu`, user có sudo. README mục G.1b khuyến nghị user riêng không sudo; CI/CD này chưa làm theo hướng đó (blocker B8 vẫn còn).

## 11. Chạy lại bài kiểm tra script

Sau khi sửa bất cứ thứ gì trong `deploy/bin/` (cần Docker Desktop đang chạy):

```powershell
npm run build
docker run --rm -v "${PWD}:/repo:ro" node:22-bookworm bash /repo/deploy/test/scripts-e2e.sh
```

Cuối cùng phải in `RESULT: 54 passed, 0 failed`. Ngoài ra `npm test` có các kiểm tra tĩnh cho workflow, script và file PM2 (`apps/api/test/deploy-config.test.ts`).
