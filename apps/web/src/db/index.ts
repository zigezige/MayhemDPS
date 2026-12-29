import { openDB } from 'idb';
import type { MayhemMatch, PlayerProfile, SyncCheckpoint } from '@mayhemdps/shared';

const databasePromise = openDB('mayhemdps_db', 2, {
  upgrade(database, _oldVersion, _newVersion, transaction) {
    if (!database.objectStoreNames.contains('profiles')) {
      database.createObjectStore('profiles', { keyPath: 'profileKey' });
    }
    let matches;
    if (!database.objectStoreNames.contains('matches')) {
      matches = database.createObjectStore('matches', { keyPath: 'id' });
    } else {
      matches = transaction.objectStore('matches');
    }
    if (matches && !matches.indexNames.contains('by-profile')) {
      matches.createIndex('by-profile', 'profileKey');
    }
    if (!database.objectStoreNames.contains('checkpoints')) {
      database.createObjectStore('checkpoints', { keyPath: 'profileKey' });
    }
  },
});

export async function listProfiles(): Promise<PlayerProfile[]> {
  return (await databasePromise).getAll('profiles');
}

export async function upsertProfile(profile: PlayerProfile): Promise<void> {
  const tx = (await databasePromise).transaction('profiles', 'readwrite');
  const existing = await tx.store.get(profile.profileKey);
  await tx.store.put({ ...profile, friendIds: profile.friendIds ?? existing?.friendIds });
  await tx.done;
}

export async function updateProfileFriendIds(profileKey: string, friendIds: string[]): Promise<PlayerProfile | null> {
  const tx = (await databasePromise).transaction('profiles', 'readwrite');
  const existing = await tx.store.get(profileKey);
  if (!existing) return null;
  const updated = { ...existing, friendIds };
  await tx.store.put(updated);
  await tx.done;
  return updated;
}

export async function deleteProfile(profileKey: string): Promise<void> {
  const database = await databasePromise;
  const transaction = database.transaction(['profiles', 'matches', 'checkpoints'], 'readwrite');
  await transaction.objectStore('profiles').delete(profileKey);
  const matchStore = transaction.objectStore('matches');
  const matchKeys = await matchStore.index('by-profile').getAllKeys(profileKey);
  await Promise.all(matchKeys.map((key) => matchStore.delete(key)));
  await transaction.objectStore('checkpoints').delete(profileKey);
  await transaction.done;
}

export async function getMatchesByProfile(profileKey: string): Promise<MayhemMatch[]> {
  return (await databasePromise).getAllFromIndex('matches', 'by-profile', profileKey);
}

export async function upsertMatches(profileKey: string, incoming: MayhemMatch[]): Promise<void> {
  const database = await databasePromise;
  const transaction = database.transaction('matches', 'readwrite');
  const store = transaction.objectStore('matches');

  for (const match of incoming) {
    const previous = await store.get(match.id);
    const keepPreviousDetail = Boolean(previous?.detailLoaded && !match.detailLoaded);
    await store.put({
      ...previous,
      ...match,
      profileKey,
      teammates: match.teammates ?? previous?.teammates,
      excluded: previous?.excluded ?? match.excluded,
      ...(keepPreviousDetail
        ? {
            detailLoaded: true,
            damageToChampions: previous.damageToChampions,
            damageTaken: previous.damageTaken,
            kills: previous.kills,
            deaths: previous.deaths,
            assists: previous.assists,
            durationSec: previous.durationSec,
          }
        : {}),
    });
  }

  await transaction.done;
}

export async function setMatchExcluded(
  profileKey: string,
  gameId: string,
  excluded: boolean,
): Promise<void> {
  await bulkSetMatchesExcluded(profileKey, [gameId], excluded);
}

export async function bulkSetMatchesExcluded(
  profileKey: string,
  gameIds: string[],
  excluded: boolean,
): Promise<void> {
  await bulkUpdateMatchesExcluded(
    profileKey,
    gameIds.map((gameId) => ({ gameId, excluded })),
  );
}

export async function bulkUpdateMatchesExcluded(
  profileKey: string,
  updates: Array<{ gameId: string; excluded: boolean }>,
): Promise<void> {
  const database = await databasePromise;
  const transaction = database.transaction('matches', 'readwrite');
  const store = transaction.objectStore('matches');
  for (const { gameId, excluded } of updates) {
    const match = await store.get(`${profileKey}::${gameId}`);
    if (match) await store.put({ ...match, excluded });
  }
  await transaction.done;
}

export async function getCheckpoint(profileKey: string): Promise<SyncCheckpoint | undefined> {
  return (await databasePromise).get('checkpoints', profileKey);
}

export async function saveCheckpoint(checkpoint: SyncCheckpoint): Promise<void> {
  await (await databasePromise).put('checkpoints', checkpoint);
}

export async function clearCheckpoint(profileKey: string): Promise<void> {
  await (await databasePromise).delete('checkpoints', profileKey);
}
