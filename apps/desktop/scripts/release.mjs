import { rmSync, readFileSync, writeFileSync, readdirSync, copyFileSync, mkdirSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

process.chdir(fileURLToPath(new URL('..', import.meta.url)));
const config = JSON.parse(readFileSync('src-tauri/tauri.conf.json', 'utf8'));
const origin = new URL(process.env.MDPS_PUBLIC_BASE_URL ?? '');
if (origin.protocol !== 'https:' || origin.href !== origin.origin + '/')
  throw Error('MDPS_PUBLIC_BASE_URL 必须为 HTTPS 根地址');
const pubkey = process.env.MDPS_UPDATER_PUBKEY?.trim();
if (!pubkey || !process.env.TAURI_SIGNING_PRIVATE_KEY) throw Error('缺少更新公钥或签名私钥');
const { version } = config;
const debug = process.argv.includes('--debug');
if (process.env.GITHUB_REF_TYPE === 'tag' && process.env.GITHUB_REF_NAME !== 'desktop-v' + version)
  throw Error('标签与 tauri.conf.json 版本不一致');
const base = origin.origin + '/downloads/';
const extra = {
  bundle: { createUpdaterArtifacts: true },
  plugins: { updater: { endpoints: [base + 'latest.json'], pubkey } },
};
try {
  writeFileSync('src-tauri/release.conf.json', JSON.stringify(extra));
  execFileSync(
    process.execPath,
    [
      'node_modules/@tauri-apps/cli/tauri.js',
      'build',
      ...(debug ? ['--debug'] : []),
      '--ci',
      '--bundles',
      'nsis',
      '--config',
      'src-tauri/release.conf.json',
    ],
    { stdio: 'inherit' },
  );
} finally {
  rmSync('src-tauri/release.conf.json', { force: true });
}
const folder = resolve(
  process.env.CARGO_TARGET_DIR ?? 'src-tauri/target',
  debug ? 'debug' : 'release',
  'bundle/nsis',
);
const candidates = readdirSync(folder).filter((n) => n.endsWith('_' + version + '_x64-setup.exe'));
if (candidates.length !== 1) throw Error('未找到唯一的当前版本 x64 NSIS 安装包');
const exe = candidates[0];
const signature = readFileSync(join(folder, exe + '.sig'), 'utf8').trim();
if (!signature) throw Error('缺少安装包签名');
const manifest = {
  version,
  notes: process.env.MDPS_RELEASE_NOTES ?? '',
  pub_date: new Date().toISOString(),
  platforms: { 'windows-x86_64': { url: base + encodeURIComponent(exe), signature } },
};
const output = join('dist', debug ? 'debug' : version);
mkdirSync(output, { recursive: true });
for (const name of [exe, exe + '.sig']) copyFileSync(join(folder, name), join(output, name));
writeFileSync(join(output, 'latest.json'), JSON.stringify(manifest, null, 2) + '\n');
console.log('已生成安装包、签名和清单', output);
