# Ubuntu 从零部署清单

本手册面向**没有服务器运维经验的新手**，照着下面步骤从头执行，大约 15 分钟即可把车队服务端（自动 HTTPS + 网页版 + API + 数据库 + 每日自动备份）搭起来。

> **全流程总览**：准备域名与端口 → 安装 Docker 和 Git → 下载代码 → 配置 `.env` → 运行体检脚本 → 启动服务 → 创建车队并登录 → 上传桌面端安装包。

---

## 0. 开始前准备（在电脑浏览器里先做好）

在登录服务器之前，先确认这 3 件事已经就绪：

1. **一台 Ubuntu 服务器**：推荐 **Ubuntu 22.04 或 24.04**（至少 1 核 2G 内存、20G 硬盘；如果是 1G/2G 小内存，构建时若遇内存不足可看文末「常见排障」开启 Swap）。记下它的**公网 IP** 和 SSH 登录账号（通常是 `ubuntu` 或 `root`）。
2. **解析好域名**：到你的域名控制台（阿里云 / 腾讯云 / Cloudflare 等）添加一条 **A 记录**：
   - 记录类型：`A`
   - 主机记录：例如 `team`（最终访问地址就是 `team.你的域名.com`）
   - 记录值：填你的服务器**公网 IP**
   - 如果只用 IPv4 访问，跳过域名解析和 80/443 放行，保留 SSH 访问并放行实际使用的 `HTTP_PORT`（默认 `18874`）。完成第 1~3 步后转到「进阶：纯 IP + HTTP 部署模式」。
3. **放行云安全组端口**：到云服务器控制台的**安全组 / 防火墙**规则里，放行以下 **TCP 入站端口**：
   - `22`（SSH 远程登录）
   - `80`（HTTP，用于自动申请 HTTPS 证书）
   - `443`（HTTPS，网页和桌面端访问）

---

## 1. 登录服务器并安装 Docker 与 Git

在自己电脑打开终端（Windows 用 PowerShell，macOS 用终端），SSH 登录服务器：

```sh
ssh ubuntu@你的服务器公网IP
```

> 如果是 `root` 账号登录，把上面的 `ubuntu` 换成 `root` 即可；下方命令里的 `sudo` 对 `root` 用户同样有效。

### 1.1 安装基础工具与 Docker Engine + Compose v2

按顺序复制下面整段命令粘贴到服务器终端执行（使用 Docker 官方源，会自动安装 Docker 和 `docker compose` 插件）：

```sh
sudo apt-get update
sudo apt-get install -y ca-certificates curl git

sudo install -m 0755 -d /etc/apt/keyrings
sudo curl -fsSL https://download.docker.com/linux/ubuntu/gpg -o /etc/apt/keyrings/docker.asc
sudo chmod a+r /etc/apt/keyrings/docker.asc

echo \
  "deb [arch=$(dpkg --print-architecture) signed-by=/etc/apt/keyrings/docker.asc] https://download.docker.com/linux/ubuntu \
  $(. /etc/os-release && echo "${UBUNTU_CODENAME:-$VERSION_CODENAME}") stable" | \
  sudo tee /etc/apt/sources.list.d/docker.list > /dev/null

sudo apt-get update
sudo apt-get install -y docker-ce docker-ce-cli containerd.io docker-buildx-plugin docker-compose-plugin
sudo systemctl enable --now docker
```

> **如果你的服务器在国内且官方源下载很慢/超时**，可以把上面两处 `https://download.docker.com` 替换为阿里云镜像 `https://mirrors.aliyun.com/docker-ce`，其余命令完全不变。

### 1.2 允许当前用户直接运行 Docker（避免 `permission denied`）

执行下面两行（如果你本来就是 `root` 登录可跳过这一小节）：

```sh
sudo usermod -aG docker "$USER"
newgrp docker
```

> 如果后续新开 SSH 窗口，权限会自动永久生效；当前窗口必须跑一下 `newgrp docker` 或退出重新 SSH 登录，否则直接敲 `docker` 会报权限不足。

### 1.3 检查系统防火墙（UFW）与环境是否就绪

如果 Ubuntu 系统自带的 `ufw` 防火墙处于开启状态，确保放行 22、80、443：

```sh
sudo ufw status
# 如果上面显示 Status: active，请执行下面三行；显示 inactive 则无需执行
sudo ufw allow 22/tcp
sudo ufw allow 80/tcp
sudo ufw allow 443/tcp
```

验证 Docker、Compose v2 和 80/443 端口状态：

```sh
docker info > /dev/null && echo "Docker 正常"
docker compose version
ss -ltn 'sport = :80 or sport = :443'
```

- 前两条应分别打印 `Docker 正常` 和 `Docker Compose version v2.x.x`。
- 最后一条 `ss` 命令：
  - **只打印一行表头、下面没有其他内容**：说明 80/443 端口空闲，后面正常走 **第 2 → 3 → 4 → 5 → 6 步** 即可。
  - **如果下面有列出 `:80` 或 `:443`**（说明服务器上原本就装了 Nginx、Caddy 或宝塔/1Panel）：请正常完成第 2、3 步后，跳到后文的 **「进阶：宿主机已有 Nginx / Caddy 共存模式」**。

---

## 2. 下载完整项目代码

Docker 构建需要用到仓库里的前端和后端源码，必须**完整克隆整个仓库**，然后进入 `deploy/` 目录（后续所有服务器命令都在 `deploy/` 目录执行）：

```sh
git clone https://github.com/zigezige/MayhemDPS.git ~/MayhemDPS
cd ~/MayhemDPS/deploy
```

> 如果你自己 Fork 了仓库，把上面的 Git 地址换成你自己的仓库地址即可。

---

## 3. 创建数据目录并配置 `.env`

以下命令仅用于**首次全新部署**（以后升级代码不要重跑）。如果想把数据存到别的位置，先改第一行的 `DATA_DIR`，并在 `.env` 里填相同绝对路径。

```sh
DATA_DIR=/srv/mayhemdps
sudo mkdir -p "$DATA_DIR"/{pgdata,backups,downloads}
sudo chown -R "$USER:$USER" "$DATA_DIR/downloads"

cp .env.example .env
chmod 600 .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" .env
nano .env
```

上面最后一行会打开 `nano` 文本编辑器。**你只需要修改两行**（数据库密码 `POSTGRES_PASSWORD=` 刚才已经自动生成 64 位随机十六进制串填好了，不要手动乱改）：

1. **`DOMAIN=`**：把 `team.example.com` 改成你自己的**纯域名**（例如 `team.mydomain.com`）。**不要**带 `https://`，**不要**带末尾 `/`，**不要**带端口号。若走纯 IP + HTTP 模式，则填服务器纯 IPv4（例如 `1.2.3.4`），按需取消注释并设置 `HTTP_PORT`。
2. **`TEAM_DEFAULT_AREA_ID=`**：对照下表改成你们车队所在的国服 SGP 大区编号（桌面端同步会严格核对此大区）：

| `TEAM_DEFAULT_AREA_ID` | 大区 | SGP 标识 |
| --- | --- | --- |
| `1` | 艾欧尼亚 | HN1 |
| `14` | 黑色玫瑰 | HN10 |
| `31` | 峡谷之巅 | BGP2 |
| `101` | 联盟一区 | NJ100 |
| `102` | 联盟二区 | GZ100 |
| `103` | 联盟三区 | CQ100 |
| `104` | 联盟四区 | TJ100 |
| `105` | 联盟五区 | TJ101 |

> **`nano` 保存退出方法**：改完后按 `Ctrl + O` → 直接按 `Enter` 确认文件名 → 按 `Ctrl + X` 退出编辑器。
> 请妥善保管 `.env` 文件，不要提交到 Git 或发给别人。

---

## 4. 运行部署前自动体检（先排雷）

启动前先运行仓库自带的体检脚本，它会自动核对目录、Docker、`.env` 格式、大区号、密码安全字符、端口占用和域名解析（若无域名走纯 IP 模式或宿主机 80/443 已被占用，请改看后文对应进阶小节，分别执行 `sh ./preflight.sh --http` 或 `sh ./preflight.sh --proxy`）：

```sh
sh ./preflight.sh
```

- 目标结果：末尾显示 **`体检完成，失败 0 项`**。
- 如果有 `[FAIL]`：严格照着该行给出的提示命令修复，再重新跑一次 `sh ./preflight.sh`。
- 如果出现 `[WARN] 域名无法解析`：说明第 0 步的 DNS A 记录还没配好或刚配完尚未生效，等几分钟再测；务必确认解析生效后再启动，否则 HTTPS 证书申请会失败。

---

## 5. 启动服务并验收 HTTPS

体检通过后执行构建并后台启动（如果宿主机已有 Nginx/Caddy 占用了 80/443，或没有域名需走纯 IP 模式，请跳过本节改看后文「进阶：宿主机已有 Nginx / Caddy 共存模式」或「进阶：纯 IP + HTTP 部署模式」）：

```sh
docker compose up -d --build
```

> **首次构建需要 2~5 分钟**（下载基础镜像、安装依赖并编译前端与后端），期间终端刷屏属于正常现象，耐心等待命令执行完毕回到提示符即可。

启动完成后检查 4 个容器的状态：

```sh
docker compose ps
```

确认 `caddy`、`api`、`postgres`、`backup` 全部为 `Up`（`api` 与 `postgres` 会显示 `healthy`）。等待约 10~30 秒让 Caddy 自动签发完 Let's Encrypt HTTPS 证书，然后测试健康接口：

```sh
read -rp '输入你的纯域名：' domain
curl -fsS "https://$domain/api/health"
```

终端返回 `{"ok":true}`（或者在自己电脑浏览器打开 `https://你的域名/api/health` 显示 `{"ok":true}`），说明服务端与 HTTPS 已全部部署成功！

---

## 6. 初始化车队并领取管理员邀请链接

把下面命令里的 `"海克斯车队"` 改成你的车队名，把 `"管理员昵称#标签"` 改成你游戏里的 Riot ID（例如 `"小明#12345"`），执行一次即可：

```sh
docker compose exec api node dist/cli/bootstrap.js \
  --team-name "海克斯车队" \
  --admin-riot-id "管理员昵称#标签"
```

> 命令默认自动读取 `.env` 中的 `TEAM_DEFAULT_AREA_ID`，无需手写 `--area-id`（避免与 `.env` 填不一致）。可选传 `--slug` 指定车队标识，默认为 `default`。

**非常重要**：
- 命令执行成功后会在终端打印两行内容：
  - 第 1 行：你的**个人密钥**（形如 `mdps_xxxx...`）
  - 第 2 行：你的**专属邀请链接**（形如 `https://你的域名/invite#mdps_xxxx...`）
- 同一车队**只会在首次建队时打印这一次**，请**立刻复制保存到密码管理器或备忘录**！
- 现在直接在电脑或手机浏览器打开第 2 行的完整邀请链接，就会自动登录车队网页版；点击页面顶栏的 **「车队管理」** 即可添加队友、复制队友的专属邀请链接或随时重置/停用密钥（重签默认会吊销旧密钥和旧会话）。

---

## 7. 上传轻量桌面端安装包并启用自动更新

服务端跑起来后，把 Windows 桌面端安装包放到服务器 `/srv/mayhemdps/downloads/`，你和队友就能直接下载安装并享受后续自动升级：

1. 先按 [../apps/desktop/README.md](../apps/desktop/README.md) 通过 GitHub Actions（推荐，免装本机 Rust 环境）或本地签名构建出 3 个文件：
   - `MayhemDPS_<版本>_x64-setup.exe`（安装包）
   - `MayhemDPS_<版本>_x64-setup.exe.sig`（签名文件）
   - `latest.json`（更新清单，确保里面指向带版本号的新 `.exe` 文件名）
2. 在**你自己电脑**打开上述 3 个文件所在的目录，上传到服务器（**先传 `.exe` 和 `.sig`，最后原子替换 `latest.json`**）：

   **如果你在 Windows PowerShell 中操作**：
   ```powershell
   $hostTarget = Read-Host 'SSH 用户@服务器（如 ubuntu@1.2.3.4）'
   $domain = Read-Host '纯域名（如 team.example.com）'
   $exe = Read-Host '带版本号的 .exe 文件名（如 MayhemDPS_0.1.0_x64-setup.exe）'
   $dest = '/srv/mayhemdps/downloads'

   scp $exe "$exe.sig" "${hostTarget}:$dest/"
   if ($LASTEXITCODE) { throw '安装包上传失败' }
   scp 'latest.json' "${hostTarget}:$dest/latest.json.tmp"
   if ($LASTEXITCODE) { throw '清单上传失败' }
   ssh $hostTarget "mv '$dest/latest.json.tmp' '$dest/latest.json'"
   if ($LASTEXITCODE) { throw '清单发布失败' }

   curl.exe -fI "https://$domain/downloads/latest.json"
   curl.exe -fI "https://$domain/downloads/$exe"
   curl.exe -fI "https://$domain/downloads/$exe.sig"
   ```

   **如果你在 Linux / macOS / Git Bash 中操作**：
   ```sh
   read -rp 'SSH 用户@服务器：' host
   read -rp '纯域名：' domain
   read -rp '带版本号的 .exe 文件名：' exe
   dest=/srv/mayhemdps/downloads
   scp "$exe" "$exe.sig" "$host:$dest/" &&
     scp latest.json "$host:$dest/latest.json.tmp" &&
     ssh "$host" "mv '$dest/latest.json.tmp' '$dest/latest.json'"
   curl -fI "https://$domain/downloads/latest.json"
   curl -fI "https://$domain/downloads/$exe"
   curl -fI "https://$domain/downloads/$exe.sig"
   ```

3. 核对上面 `curl -fI` 的响应头：
   - `latest.json` 应包含 `Cache-Control: no-store, max-age=0`
   - `.exe` 与 `.sig` 应包含 `Cache-Control: public, max-age=31536000, immutable`
4. 把 `https://你的域名/downloads/MayhemDPS_<版本>_x64-setup.exe` 发给队友双击安装，打开后粘贴各自的邀请链接即可使用。不要复用旧版本文件名。

---

## 进阶：宿主机已有 Nginx / Caddy 共存模式

如果你的 Ubuntu 服务器上**已经跑了其他网站占用了 80/443**，不要用第 5 步的独立模式，按本节启动。共存模式要求 Docker Compose v2.24+（`!override` 需 **2.24.4 及以上**）。容器仅在本机回环地址 `127.0.0.1:8080` 提供 HTTP（可在 `.env` 中取消注释 `PROXY_PORT` 修改端口），由你原有的 Nginx 或 Caddy 负责 HTTPS 证书与反代。

1. 在 `~/MayhemDPS/deploy` 先跑共存模式体检，确认无 `[FAIL]`：
   ```sh
   sh ./preflight.sh --proxy
   ```
2. 启动容器：
   ```sh
   docker compose -f docker-compose.yml -f docker-compose.proxy.yml up -d --build
   ```
3. **共存模式每次打开新 SSH 终端**，进入 `~/MayhemDPS/deploy` 后先执行一次下面命令，后续建队（第 6 步）、查看日志、升级、恢复等所有 `docker compose ...` 简写命令就会自动带上两份配置：
   ```sh
   export COMPOSE_FILE=docker-compose.yml:docker-compose.proxy.yml
   docker compose ps
   ```
4. 在宿主机现有反代软件中二选一配置（同步上传最大 2 MiB，Nginx 请求体上限至少设为 `4m`）：

   **宿主机使用 Nginx**（放在该域名已有 HTTPS 证书的 `server { ... }` 块内）：
   ```nginx
   client_max_body_size 4m;
   location / {
       proxy_pass http://127.0.0.1:8080;
       proxy_set_header Host $host;
       proxy_set_header X-Forwarded-Proto $scheme;
       proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
       proxy_buffering off;
   }
   ```

   **宿主机使用 Caddy**：
   ```caddyfile
   team.example.com {
       reverse_proxy http://127.0.0.1:8080 {
           flush_interval -1
       }
   }
   ```

5. 重载宿主机 Nginx/Caddy 后，按第 5 步的 `curl -fsS "https://你的域名/api/health"` 验收，再继续第 6 步初始化车队。
   > 说明：服务端生产环境 `trustProxy` 默认只信任单跳代理（`hop === 0`），两层代理下登录兑换接口 `/api/auth/exchange` 按宿主机反代地址共享每分钟 15 次的限额，亲友车队通常不受影响。

---

## 进阶：纯 IP + HTTP 部署模式

**纯 HTTP 没有 TLS 加密，个人密钥（`mdps_...`）和会话 Cookie 都会明文传输。** 仅建议亲友车队在可控网络中使用。此模式需要 Docker Compose v2.24.4+ 支持 `!override`。

在 `~/MayhemDPS/deploy/.env` 中将 `DOMAIN` 改为服务器的纯 IPv4 地址，例如 `DOMAIN=1.2.3.4`，不带协议、端口或路径。宿主机默认使用 TCP 18874。已有的 `.env` 会保留原端口，如需切换请改为 `HTTP_PORT=18874`。在云安全组和已启用的 `ufw` 中放行对应 TCP 端口，建议将来源限制为车队成员的 IP。

在 `~/MayhemDPS/deploy` 下运行体检，确认无 `[FAIL]` 后启动服务。每次新开 SSH 终端后，重新执行下方的 `export` 命令，让后续建队、升级等命令沿用 HTTP 配置。

```sh
sh ./preflight.sh --http
docker compose -f docker-compose.yml -f docker-compose.http.yml up -d --build
export COMPOSE_FILE=docker-compose.yml:docker-compose.http.yml
```

用 `curl -fsS "http://1.2.3.4:18874/api/health"` 验收，将示例 IP 和端口替换为实际值。返回 `{"ok":true}` 后，继续按第 6 步初始化车队。

桌面端自动在线更新仍强制使用 HTTPS。请在 Windows 本地仓库根目录运行 `pnpm build:desktop` 构建 NSIS 安装包，手动分发给成员，也可放入服务器的 `/srv/mayhemdps/downloads/` 供成员通过 HTTP 手动下载。

---

## 日常升级与常见排障

### 升级服务端版本

进入 `~/MayhemDPS/deploy`，建议先手动备份一次再拉代码重建（共存模式记得先 `export COMPOSE_FILE=docker-compose.yml:docker-compose.proxy.yml`；纯 IP 模式记得先 `export COMPOSE_FILE=docker-compose.yml:docker-compose.http.yml`）：

```sh
cd ~/MayhemDPS/deploy
docker compose exec backup sh /backup.sh once
git pull
docker compose up -d --build
docker compose ps
```

### 查看运行日志（按 `Ctrl + C` 退出）

```sh
docker compose logs -f caddy
docker compose logs -f api
docker compose logs backup
```

### 小白高频坑速查

- **`docker compose up --build` 卡死或报 `Killed` / `JavaScript heap out of memory`**：通常是 1G/2G 小内存服务器编译前端时内存耗尽，给 Ubuntu 临时加一个 2G 交换空间（Swap）即可解决：
  ```sh
  sudo fallocate -l 2G /swapfile
  sudo chmod 600 /swapfile
  sudo mkswap /swapfile
  sudo swapon /swapfile
  echo '/swapfile none swap sw 0 0' | sudo tee -a /etc/fstab
  ```
- **浏览器打不开 HTTPS 或报证书错误**：依次检查 ① 域名 A 记录是否已生效；② 云安全组与 `ufw` 是否放行 TCP 80 和 443；③ 执行 `docker compose logs caddy` 查看 Let's Encrypt 申请失败的具体原因。
- **`api` 一直 `unhealthy` 或反复重启**：执行 `docker compose logs api` 查看报错，最常见原因是 `.env` 里的 `POSTGRES_PASSWORD` 含非法 URL 字符，或已有数据库曾改过密码但数据库内角色密码未同步更新。
- **修改已有数据库密码**：仅改 `.env` 不会修改已初始化好的 PostgreSQL 密码。先执行 `docker compose exec postgres psql -U mayhemdps -d mayhemdps`，在提示符里输入 `\password mayhemdps` 按提示设新密码，再输入 `\q` 退出；随后把相同新密码写入 `.env` 并执行 `docker compose up -d`。
- **建队前填错了大区**：直接改 `.env` 中的 `TEAM_DEFAULT_AREA_ID`，执行 `docker compose up -d` 让配置生效后再跑第 6 步建队。若**已经建过队**，车队大区已写入数据库不会随 `.env` 改变，请先备份并确认是否已有战绩数据，再决定迁移或用新 `--slug` 建队。

---

## 备份与恢复

系统已内置自动备份容器，**北京时间每日 04:00 自动备份**到 `/srv/mayhemdps/backups/`，自动保留最近 30 天。建议定期把备份文件复制到电脑或云盘异地留存。

### 手动立即备份一次

```sh
docker compose exec backup sh /backup.sh once
```

> 手动备份会覆盖当天的同名备份文件，恢复当天备份前请先将目标文件另存到安全位置。

### 从备份恢复（会覆盖当前数据库）

以下命令请在 Bash 下逐行核对后执行，任一步失败立刻停止（如果自定义了 `DATA_DIR`，先执行 `DATA_DIR=你的路径`）。恢复前的当前库会自动保存在仓库外的 `$HOME/` 目录中：

```sh
set -o pipefail
umask 077
backups="${DATA_DIR:-/srv/mayhemdps}/backups"
sudo ls -lh "$backups"
read -rp '目标日期 YYYYMMDD：' day
file="$backups/mayhemdps-$day.dump"
sudo cat "$file" | docker compose exec -T postgres pg_restore -l
docker compose stop api backup
docker compose exec -T postgres pg_dump -U mayhemdps -Fc mayhemdps > "$HOME/before-restore-$(date +%Y%m%d-%H%M%S).dump"
sudo cat "$file" | docker compose exec -T postgres pg_restore -U mayhemdps -d mayhemdps --single-transaction --clean --if-exists
```

确认上面无报错后重新拉起服务并复查健康接口：

```sh
docker compose up -d
docker compose ps
```

---

## 同步与查询约定

同步请求按北京时间分年，未指定年份时使用当前年。创建任务返回 `runId`，计划和状态的 `members[].cursor` 返回覆盖信息。上传后按成员 `complete`，成功才更新个人水位。批量剔除请求示例为 `{"matchIds":[1,2],"excluded":true}`。剔除仅作为个人标记，聚合统计按原始对局计算。胜率取 0 到 1，综合贡献暂按场均对英雄伤害加场均承伤排序，缺少任一指标时贡献为 `null`。单场双方都有车队成员时，车队统计只计人数较多的一侧，人数相同时取先入库侧。
