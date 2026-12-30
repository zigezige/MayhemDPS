# Ubuntu 部署

在 Ubuntu 安装 Docker Engine 与 Compose v2，域名解析到服务器并开放 TCP 80、443。以下命令在仓库 deploy 目录执行。数据库仅在内部网络可达。首次启动前设置域名、大区和随机十六进制密码（会拼入数据库 URL），妥善保管 .env。已有数据库改密需同时修改数据库角色密码。

```sh
sudo mkdir -p /srv/mayhemdps/{pgdata,backups,downloads}
cp .env.example .env
chmod 600 .env
sed -i "s/^POSTGRES_PASSWORD=.*/POSTGRES_PASSWORD=$(openssl rand -hex 32)/" .env
nano .env
docker compose config -q
docker compose up -d --build
docker compose ps
docker compose exec api node dist/cli/bootstrap.js --team-name "海克斯车队" --area-id 1 --admin-riot-id "管理员昵称#标签"
```

API 启动时自动迁移，健康地址为 https://你的域名/api/health。建队可指定 --slug，默认 default。同一 slug 只首次输出管理员密钥和 /invite# 邀请链接，请立即保存到密码管理器。Phase 1 托管现有网页，邀请页自动兑换将在 Phase 2 接入。当前可用 POST /api/auth/exchange 发送 JSON `{"token":"个人密钥"}` 获取 Cookie，桌面端可加 `"client":"desktop"` 仅校验身份。密钥重签默认吊销已有密钥和会话。

将带版本号的安装包、签名和 latest.json 放到 /srv/mayhemdps/downloads，先上传安装包，最后原子替换清单。安装包长缓存，清单禁用缓存。签名私钥留在构建机。

## 备份与恢复

北京时间每日 04:00 备份，保留 30 天。定期复制到加密异地存储并在独立数据库做恢复演练。手动备份会替换当天文件。恢复会覆盖现有数据，先将目标备份复制到安全位置，并另存当前库。

```sh
docker compose exec backup sh /backup.sh once
sudo ls -lh /srv/mayhemdps/backups
# 按实际日期设置目标文件
file=/srv/mayhemdps/backups/mayhemdps-20261229.dump
sudo cat "$file" | docker compose exec -T postgres pg_restore -l
docker compose stop api backup
docker compose exec -T postgres pg_dump -U mayhemdps -Fc mayhemdps > before-restore.dump
sudo cat "$file" | docker compose exec -T postgres pg_restore -U mayhemdps -d mayhemdps --single-transaction --clean --if-exists
# 确认恢复成功后再启动
docker compose up -d
docker compose ps
```

## 同步与查询约定

同步请求按北京时间分年，未指定年份时使用当前年。创建任务返回 runId，计划和状态的 members[].cursor 返回覆盖信息。上传后按成员 complete，成功才更新个人水位。批量剔除请求示例为 `{"matchIds":[1,2],"excluded":true}`。剔除仅作为个人标记，聚合统计按原始对局计算。胜率取 0 到 1，综合贡献暂按场均对英雄伤害加场均承伤排序，缺少任一指标时贡献为 null。单场双方都有车队成员时，车队统计只计人数较多的一侧，人数相同时取先入库侧。
