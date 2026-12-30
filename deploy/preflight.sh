#!/bin/sh
usage() {
    echo '用法：sh ./preflight.sh [--proxy | --http]（宿主机已有反代用 --proxy，纯 IP HTTP 用 --http）'
}
mode=default
case "$#:$1" in
    0:) ;;
    1:--proxy) mode=proxy ;;
    1:--http) mode=http ;;
    1:-h|1:--help) usage; exit 0 ;;
    *) usage >&2; exit 2 ;;
esac

fails=0
warns=0
ok() { printf '[OK] %s\n' "$*"; }
warn() { warns=$((warns + 1)); printf '[WARN] %s\n' "$*"; }
fail() { fails=$((fails + 1)); printf '[FAIL] %s\n' "$*"; }
compose() {
    case "$mode" in
        proxy) docker compose -f docker-compose.yml -f docker-compose.proxy.yml "$@" ;;
        http) docker compose -f docker-compose.yml -f docker-compose.http.yml "$@" ;;
        default) docker compose -f docker-compose.yml "$@" ;;
    esac
}

set -- ./docker-compose.yml ./Caddyfile ../package.json ../pnpm-lock.yaml ../apps/server/package.json ../apps/web/package.json
if [ "$mode" != default ]; then
    set -- "$@" "./docker-compose.$mode.yml" ./Caddyfile.proxy
fi
for file do
    if [ -f "$file" ]; then ok "$file"; else fail "缺少 $file，请在完整仓库的 deploy/ 下运行"; fi
done

docker_available=no
compose_available=no
if ! command -v docker >/dev/null 2>&1; then
    fail '请安装 Docker Engine'
else
    docker_available=yes
fi
if [ "$docker_available" = yes ]; then
    if docker info >/dev/null 2>&1; then
        ok 'Docker 服务可访问'
    else
        fail '请检查当前用户的 Docker 权限或执行 sudo systemctl start docker'
    fi
    if docker compose version >/dev/null 2>&1; then
        compose_available=yes
        ok 'Docker Compose 插件'
    else
        fail '请安装 Docker Compose v2 插件，不能只安装 docker-compose v1'
    fi
fi

domain=
area=
password=
data=
port=
http_port=
buildkit=
if [ -r .env ] && [ -f .env ]; then
    ok '.env 可读'
    if grep -q "$(printf '\r')" .env; then
        fail "请转换 CRLF：sed -i 's/\r$//' .env"
    else
        ok '.env 无 CRLF'
    fi
    permissions=$(stat -c %a .env)
    case "$permissions" in
        600|400) ok ".env 权限 $permissions" ;;
        *) warn '建议执行 chmod 600 .env' ;;
    esac

    # 仅读取已知键，不执行文件内容。
    while IFS= read -r line || [ -n "$line" ]; do
        case "$line" in *=*) ;; *) continue ;; esac
        key=$(printf '%s' "${line%%=*}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        value=$(printf '%s' "${line#*=}" | sed 's/^[[:space:]]*//;s/[[:space:]]*$//')
        case "$value" in
            \"*\"|\'*\') value=${value#?}; value=${value%?} ;;
        esac
        case "$key" in
            DOMAIN) domain=$value ;;
            TEAM_DEFAULT_AREA_ID) area=$value ;;
            POSTGRES_PASSWORD) password=$value ;;
            DATA_DIR) data=$value ;;
            PROXY_PORT) port=$value ;;
            HTTP_PORT) http_port=$value ;;
            DOCKER_BUILDKIT) buildkit=$value ;;
        esac
    done < .env
else
    fail '缺少或无法读取 .env，首次部署请执行 cp .env.example .env'
fi

if [ "${DOCKER_BUILDKIT:-}" = 0 ] || [ "$buildkit" = 0 ]; then
    fail '请取消 DOCKER_BUILDKIT=0，以便使用 Dockerfile.api.dockerignore'
else
    ok '未禁用 BuildKit'
fi
if [ "$mode" = http ]; then
    octet='(25[0-5]|2[0-4][0-9]|1[0-9]{2}|[1-9]?[0-9])'
    if [ "${domain%%.*}" != 0 ] && [ "${domain%%.*}" != 127 ] &&
        printf '%s\n' "$domain" | LC_ALL=C grep -Eq "^($octet\.){3}$octet$"; then
        ok "DOMAIN=$domain"
    else
        fail 'DOMAIN 在 --http 模式下请填写公网或局域网纯 IPv4 地址（不能含协议、路径、端口，且不能为 0.* / 127.*）'
    fi
elif [ "$domain" != team.example.com ] && printf '%s\n' "$domain" |
    LC_ALL=C grep -Eq '^([A-Za-z0-9]([A-Za-z0-9-]*[A-Za-z0-9])?\.)+([A-Za-z]{2,}|[Xx][Nn]--[A-Za-z0-9-]{2,})$'; then
    ok "DOMAIN=$domain"
else
    fail 'DOMAIN 请填写真实纯域名，不能含协议、路径、空白或端口'
    domain=
fi
case "$area" in
    1|14|31|101|102|103|104|105) ok "TEAM_DEFAULT_AREA_ID=$area" ;;
    *) fail 'TEAM_DEFAULT_AREA_ID 仅支持 1 艾欧尼亚(HN1)、14 黑色玫瑰(HN10)、31 峡谷之巅(BGP2)、101 联盟一区(NJ100)、102 联盟二区(GZ100)、103 联盟三区(CQ100)、104 联盟四区(TJ100)、105 联盟五区(TJ101)' ;;
esac
if printf '%s\n' "$password" | LC_ALL=C grep -Eq '^[A-Za-z0-9._~-]{16,}$'; then
    ok '数据库密码格式'
else
    fail 'POSTGRES_PASSWORD 至少 16 位，仅允许 [A-Za-z0-9._~-]，推荐 openssl rand -hex 32'
fi
ports='80 443'
if [ "$mode" = http ]; then
    http_port=${http_port:-18874}
    if printf '%s\n' "$http_port" | grep -Eq '^[0-9]+$' && [ "$http_port" -ge 1 ] 2>/dev/null && [ "$http_port" -le 65535 ]; then
        ports=$http_port
        ok "HTTP_PORT=$http_port"
    else
        ports=
        fail 'HTTP_PORT 必须是 1..65535 的整数'
    fi
elif [ "$mode" = proxy ]; then
    port=${port:-8080}
    if printf '%s\n' "$port" | grep -Eq '^[0-9]+$' && [ "$port" -ge 1 ] 2>/dev/null && [ "$port" -le 65535 ]; then
        ports=$port
        ok "PROXY_PORT=$port"
    else
        ports=
        fail 'PROXY_PORT 必须是 1..65535 的整数'
    fi
fi

data=${data:-/srv/mayhemdps}
for dir in pgdata backups downloads; do
    if [ -d "$data/$dir" ]; then
        ok "$data/$dir"
    else
        fail "缺少目录，请执行 sudo mkdir -p \"$data/$dir\""
    fi
done
if [ -d "$data/downloads" ] && [ -w "$data/downloads" ]; then
    ok 'downloads 可写'
else
    warn "创建目录后请执行 sudo chown -R \"\$USER:\$USER\" \"$data/downloads\""
fi

if listeners=$(ss -ltn 2>/dev/null) || listeners=$(netstat -ltn 2>/dev/null); then
    for port in $ports; do
        if printf '%s\n' "$listeners" | awk -v p="$port" '$4 ~ (":" p "$") {found=1} END {exit !found}'; then
            container_port=$port
            if [ "$mode" != default ]; then container_port=80; fi
            if [ "$compose_available" = yes ] && compose port caddy "$container_port" 2>/dev/null | grep -Eq ":$port$"; then
                ok "本项目 caddy 已运行，端口 $port 正在监听"
            elif [ "$mode" = http ]; then
                warn "端口 $port 已占用，请检查 HTTP_PORT 或占用服务"
            elif [ "$mode" = proxy ]; then
                warn "端口 $port 已占用，请检查 PROXY_PORT"
            else
                warn "端口 $port 已占用，请检查宿主机 Nginx/Caddy 或使用 --proxy"
            fi
        else
            ok "端口 $port 空闲"
        fi
    done
else
    warn '无法检查端口，请安装 iproute2 或 net-tools'
fi
if [ "$mode" != http ] && [ -n "$domain" ]; then
    if getent ahosts "$domain" >/dev/null 2>&1; then
        ok "$domain 可解析"
    else
        warn '域名无法解析，请配置 DNS A 记录并检查安全组 TCP 80/443'
    fi
fi
if [ "$compose_available" = yes ]; then
    if compose config -q; then
        ok 'Compose 配置有效'
    elif [ "$mode" != default ]; then
        fail '请检查 Compose 配置，--proxy 和 --http 模式需要 Docker Compose v2.24+（!override 需 2.24.4 起）'
    else
        fail '请检查 docker compose config -q 的错误信息'
    fi
fi
printf '体检完成，失败 %d 项，警告 %d 项\n' "$fails" "$warns"
[ "$fails" -eq 0 ]
