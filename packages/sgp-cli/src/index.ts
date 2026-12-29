import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { getBeijingYear } from '@mayhemdps/shared';
import { safeFilePart, syncSgpMatches, type SgpSyncOptions } from './sync';

interface CliOptions extends SgpSyncOptions {
  out?: string;
  help: boolean;
}

function printHelp(): void {
  console.log(`MayhemDPS 本地 SGP 全年战绩采集

用法：pnpm sync:sgp [参数]

参数：
  --year <YYYY>              北京时间统计年份，默认当前年份
  --riot-id "<昵称#标签>"     拉取指定 Riot ID，默认当前客户端账号
  --server <服务器>          指定 SGP 服务器，如 HN1 或 TENCENT_HN1
  --queue-id <队列编号>      队列编号，默认 2400
  --lockfile <路径>          显式指定 LeagueClient\lockfile
  --out <文件路径>           导出文件路径
  --help                     显示此帮助

示例：
  pnpm sync:sgp
  pnpm sync:sgp -- --year 2025
  pnpm sync:sgp -- --riot-id "昵称#标签" --server HN1 --year 2025
  pnpm sync:sgp -- --lockfile "C:\\Riot Games\\League of Legends\\LeagueClient\\lockfile"`);
}

function parseArgs(args: string[]): CliOptions {
  const options: CliOptions = {
    year: getBeijingYear(Date.now()),
    queueId: 2400,
    help: false,
  };
  const values = args.filter((argument) => argument !== '--');

  for (let index = 0; index < values.length; index += 1) {
    const argument = values[index];
    const value = values[index + 1];
    if (argument === '--help') {
      options.help = true;
      continue;
    }
    if (!value || value.startsWith('--')) throw new Error(`参数 ${argument} 缺少值。`);
    if (argument === '--year') options.year = Number(value);
    else if (argument === '--riot-id') options.riotId = value;
    else if (argument === '--server') options.server = value;
    else if (argument === '--queue-id') options.queueId = Number(value);
    else if (argument === '--lockfile') options.lockfile = value;
    else if (argument === '--out') options.out = value;
    else throw new Error(`未知参数：${argument}`);
    index += 1;
  }

  if (!Number.isInteger(options.year) || options.year < 2009 || options.year > 9999) {
    throw new Error('--year 必须是有效年份。');
  }
  if (!Number.isInteger(options.queueId) || options.queueId <= 0) {
    throw new Error('--queue-id 必须是正整数。');
  }
  return options;
}

async function run(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if (options.help) {
    printHelp();
    return;
  }

  const { bundle } = await syncSgpMatches(options, ({ message }) => console.log(message));
  const { profile } = bundle;
  const outputBase = process.env.INIT_CWD || process.cwd();
  const outputPath = options.out
    ? resolve(outputBase, options.out)
    : resolve(outputBase, `MayhemDPS-${safeFilePart(profile.riotId)}-${options.year}-sgp.json`);
  mkdirSync(dirname(outputPath), { recursive: true });
  writeFileSync(outputPath, `${JSON.stringify(bundle, null, 2)}\n`, 'utf8');

  console.log(`文件已保存到 ${outputPath}。在 MayhemDPS 页面点击“导入 JSON”即可合并档案。`);
}

try {
  await run();
} catch (error) {
  console.error(`SGP 同步失败：${(error as Error).message}`);
  process.exitCode = 1;
}
