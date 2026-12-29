import { TENCENT_SGP_SERVERS } from './sgp';
import type { AreaInfo } from './types';

const areaEntries: Array<[string, number, string]> = [
  ['艾欧尼亚', 1, '电信'],
  ['比尔吉沃特', 2, '电信'],
  ['祖安', 3, '电信'],
  ['诺克萨斯', 4, '电信'],
  ['班德尔城', 5, '电信'],
  ['德玛西亚', 6, '电信'],
  ['皮尔特沃夫', 7, '电信'],
  ['战争学院', 8, '电信'],
  ['弗雷尔卓德', 9, '电信'],
  ['巨神峰', 10, '电信'],
  ['雷瑟守备', 11, '电信'],
  ['无畏先锋', 12, '电信'],
  ['裁决之地', 13, '电信'],
  ['黑色玫瑰', 14, '电信'],
  ['暗影岛', 15, '电信'],
  ['恕瑞玛', 16, '电信'],
  ['钢铁烈阳', 17, '电信'],
  ['水晶之痕', 18, '电信'],
  ['均衡教派', 19, '电信'],
  ['扭曲丛林', 20, '网通'],
  ['教育网专区', 21, '教育网'],
  ['影流', 22, '网通'],
  ['守望之海', 23, '电信'],
  ['征服之海', 24, '电信'],
  ['卡拉曼达', 25, '电信'],
  ['巨龙之巢', 26, '电信'],
  ['皮城警备', 27, '网通'],
  ['男爵领域', 30, '网通'],
  ['峡谷之巅', 31, '特殊'],
];

export const AREAS: AreaInfo[] = areaEntries.map(([name, areaId, group]) => ({
  areaId,
  name,
  group,
}));

export function getAreaName(areaId: number): string {
  return AREAS.find((area) => area.areaId === areaId)?.name
    ?? Object.values(TENCENT_SGP_SERVERS).find((server) => server.areaId === areaId)?.name
    ?? `大区 ${areaId}`;
}
