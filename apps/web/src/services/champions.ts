export interface ChampionInfo {
  id: number;
  name: string;
  title: string;
  image: string;
}

interface CachedChampions {
  at: number;
  data: Record<number, ChampionInfo>;
}

interface DataDragonChampion {
  key: string;
  name: string;
  title: string;
}

let cachedChampions: Record<number, ChampionInfo> | null = null;

export async function getChampions(): Promise<Record<number, ChampionInfo>> {
  if (cachedChampions) return cachedChampions;

  try {
    const cachedText = localStorage.getItem('mayhem-champions');
    if (cachedText) {
      const cached = JSON.parse(cachedText) as CachedChampions;
      if (Date.now() - cached.at < 7 * 24 * 60 * 60 * 1000) {
        cachedChampions = cached.data;
        return cached.data;
      }
    }

    const versions = await fetch('https://ddragon.leagueoflegends.com/api/versions.json')
      .then((response) => response.json()) as string[];
    const version = versions[0];
    const response = await fetch(
      `https://ddragon.leagueoflegends.com/cdn/${version}/data/zh_CN/champion.json`,
    );
    const body = await response.json() as { data: Record<string, DataDragonChampion> };
    cachedChampions = Object.fromEntries(Object.entries(body.data).map(([key, champion]) => {
      const id = Number(champion.key);
      return [id, {
        id,
        name: champion.name,
        title: champion.title,
        image: `https://ddragon.leagueoflegends.com/cdn/${version}/img/champion/${key}.png`,
      }];
    }));
    localStorage.setItem('mayhem-champions', JSON.stringify({ at: Date.now(), data: cachedChampions }));
  } catch {
    cachedChampions = {};
  }

  return cachedChampions;
}
