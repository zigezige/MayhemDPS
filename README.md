# MayhemDPS

国服海克斯大乱斗年度战绩统计工具。Web 数据保存在浏览器本地，浏览器扩展复用当前 WeGame 登录态；可选的本地 SGP 脚本在运行时读取 LOL 客户端临时凭证并直接导出战绩。项目不保存账号密码、不修改游戏内存、不注入进程，也不提供后端代理或示例数据。

## 安装与启动

需要 Node.js 22 与 pnpm 11。

```sh
pnpm install
pnpm dev:web
```

## 安装浏览器扩展

```sh
pnpm build:extension
```

在 Chrome 或 Edge 打开 `chrome://extensions` 或 `edge://extensions`，开启开发者模式并加载 `apps/extension/dist`。

首次同步前，请在官方 WeGame 页面登录。接口字段可能随版本变化，可在 Web 站的“接口字段校准与调试”面板检查脱敏摘要并调整识别规则。遇到验证提示时同步会暂停并保存断点，请在官方页面完成验证后继续。

## 突破 500 场上限：使用本地 SGP 脚本拉取全年海克斯战绩

先安装依赖：

```sh
pnpm install
```

临时打开 LOL 客户端并登录到大厅，然后在项目目录运行脚本。脚本从本机 LCU 获取临时令牌，按年份分页读取海克斯大乱斗记录，输出可直接导入 Web 的 JSON 文件。同步期间请保持客户端运行。

```sh
pnpm sync:sgp
pnpm sync:sgp -- --year 2025
pnpm sync:sgp -- --year 2025 --riot-id "昵称#标签"
pnpm sync:sgp -- --lockfile "C:\\Riot Games\\League of Legends\\LeagueClient\\lockfile"
```

脚本默认读取当前客户端账号，并从 LCU 信息识别服务器。需要时可用 `--server HN1` 指定服务器，或用 `--out <文件路径>` 指定输出位置。完成后在 MayhemDPS 页面点击“导入 JSON”，同 Riot ID 与大区的记录会合并到现有档案并按对局 ID 去重。
