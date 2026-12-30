# MayhemDPS Windows 桌面端

桌面端以 Tauri 2 内置 `apps/web/dist`，同步逻辑在 Rust 中执行。使用者安装 x64 NSIS 安装包即可，无需 Node 或 Rust。Windows 10/11 需要 WebView2 Evergreen Runtime，默认安装程序可联网引导安装。首次运行时粘贴完整邀请链接，或分别填写车队 HTTPS 地址和个人密钥。

## 后台同步

默认关闭自动同步，默认关闭窗口后留在托盘。可在「同步状态」修改两项偏好，或在托盘右键菜单切换自动同步。左键点击图标恢复窗口，选择「退出应用」会取消正在运行的同步并等待租约释放。

开启后，已登录的桌面端在进入大厅、结束对局后等待 15 秒，再增量同步北京时间当年的车队战绩。两次触发至少间隔 180 秒。客户端离线时每 30 秒重新探测，无法订阅本机 WebSocket 时每 15 秒检查一次游戏阶段。已有同步或大区不符时静默跳过，可在同步页查看状态。托盘中的「立即增量同步车队」不强制并行。

## 本地开发

构建机安装 Node 24、pnpm 11.7.0、Rust stable（x86_64-pc-windows-msvc）、Visual Studio 2022 Build Tools 的“使用 C++ 的桌面开发”工作负载、Windows SDK 与 WebView2。以下 PowerShell 命令在仓库根目录执行。

```powershell
rustup default stable-x86_64-pc-windows-msvc
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build
cargo test --locked --manifest-path apps/desktop/src-tauri/Cargo.toml
pnpm dev:desktop
```

开发命令在 127.0.0.1:5173 启动 Vite，请先关闭占用该端口的其他服务。按需另开终端运行 `pnpm dev:server`。仅开发模式接受 localhost 或 127.0.0.1 的 HTTP 车队地址。正式发布要求 HTTPS，客户端不跟随跨站重定向。

`pnpm build:desktop` 依次构建共享包、网页和桌面应用。默认输出在 `apps/desktop/src-tauri/target/release/bundle/nsis/`。默认配置为本地试用，更新地址与公钥使用占位值，未开启签名产物。用于分发的首个版本也要按下节签名构建，否则它没有正式公钥，无法自动升级。

## 同步与诊断

1. 登录同一大区的 LOL 客户端，进入大厅。打开「同步状态」，核对本机大区、账号和目标年份。若进程存在但读取失败，请将两端运行权限对齐，或手动选择本机 LeagueClient 目录的 lockfile。每次优先读取进程，失败后回退到记忆路径。
2. 点击「增量同步车队」。未完整覆盖的成员从最新对局向年初扫描，已完整的成员回查 24 小时。勾选「全量重扫」可忽略增量水位。每页 100 条，最多 40 页，每批 50 场。若已有其他成员在同步，界面显示其昵称和租约，仅确认后才并行。
3. 单人失败不阻断其他成员。取消保留已入库批次，未完成成员不会推进个人水位。网络中断未能关闭的租约在最后一次续租 3 分钟后失效。个人密钥被停用时重新向管理员索取。
4. 非敏感配置在 `%APPDATA%\com.mayhemdps.desktop\config.json`。个人密钥连同服务器来源存入 Windows 凭据管理器，退出登录时清除。仅 LCU 的固定回环地址允许自签证书。不要上传 lockfile、进程命令行、游戏凭据或 SGP 原始响应。网页本地档案和云端同步互相独立。

## 配置自托管更新

在受信任的构建机上首次生成一对密钥，按提示设置密码。密钥文件放在仓库外，离线备份私钥及其密码。所有后续版本必须使用同一签名身份。更新签名用于 Tauri 校验，Windows Authenticode 代码签名需另行配置。

```powershell
$key = Join-Path $HOME 'mayhemdps-updater.key'
pnpm --filter @mayhemdps/desktop exec tauri signer generate -w $key
```

发布前递增 `apps/desktop/src-tauri/tauri.conf.json` 的 version（例如 0.1.1），并同步软件包版本与 Cargo.lock。发布脚本从环境生成临时配置 `src-tauri/release.conf.json`，只写入 HTTPS 更新清单地址和公钥，覆盖占位配置并开启 createUpdaterArtifacts。私钥只通过环境传入 CLI。以下命令使用 PowerShell 7。

```powershell
$env:MDPS_PUBLIC_BASE_URL = 'https://team.example.com'
$env:MDPS_UPDATER_PUBKEY = (Get-Content -Raw "$key.pub").Trim()
$env:MDPS_RELEASE_NOTES = '本次版本说明'
$env:TAURI_SIGNING_PRIVATE_KEY = (Get-Content -Raw $key).Trim()
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = Read-Host '签名密码' -MaskInput
try {
  pnpm --filter @mayhemdps/desktop release
} finally {
  Remove-Item Env:TAURI_SIGNING_PRIVATE_KEY, Env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD
}
```

正式输出在 `apps/desktop/dist/<版本>/`，包含带版本号的 x64 安装包、同名 .exe.sig 和 latest.json。使用 `release --debug` 仅供测试签名流程，产物在 dist/debug，不可对外分发。更换域名时，旧域名上的清单仍需维护，直至旧客户端均已升级。

## CI 与 Ubuntu 发布

在 GitHub Actions 仓库 Variables 中设置 MDPS_PUBLIC_BASE_URL、MDPS_UPDATER_PUBKEY（.pub 文件完整文本）和可选 MDPS_RELEASE_NOTES。在 Secrets 中设置 TAURI_SIGNING_PRIVATE_KEY（私钥文件完整文本）和 TAURI_SIGNING_PRIVATE_KEY_PASSWORD。仅允许受信任的发布者修改工作流和发布标签。手动运行 Windows desktop release 或推送与配置版本一致的 desktop-v0.1.1 标签。下载 MayhemDPS-windows-x64 工作流产物。CI 不直接修改 Ubuntu。

确认部署账号有权写入 /srv/mayhemdps/downloads。使用仓库 deploy/Caddyfile 的 /downloads/* 路由，先放置安装包与签名，再原子更新清单，避免客户端读到未上传的文件。

```powershell
$release = 'apps/desktop/dist/0.1.1'
$target = 'deploy@team.example.com'
$dir = '/srv/mayhemdps/downloads'
scp "$release/*.exe" "$release/*.sig" "${target}:$dir/"
if ($LASTEXITCODE) { throw '安装包上传失败' }
scp "$release/latest.json" "${target}:$dir/latest.json.tmp"
if ($LASTEXITCODE) { throw '清单上传失败' }
ssh $target "mv $dir/latest.json.tmp $dir/latest.json"
curl.exe -fI https://team.example.com/downloads/latest.json
```

核对清单响应含 no-store，清单中 windows-x86_64 的 URL 可下载。用已安装的前一签名版本登录，点击新版提示，确认版本后安装。安装器文件长缓存，应使用新版本号，避免覆盖旧文件。若需回退，基于稳定代码发布版本号更高的修复包。
