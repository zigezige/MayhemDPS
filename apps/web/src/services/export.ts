import { toPng } from 'html-to-image';
import type { ExportBundle, MayhemMatch, PlayerProfile, SyncCheckpoint } from '@mayhemdps/shared';

export async function exportElementToPng(element: HTMLElement, fileName: string): Promise<void> {
  const image = await toPng(element, {
    // The mounted poster sits off screen. Reset only the export clone's offset.
    style: { position: 'static', inset: 'auto' },
    pixelRatio: 2,
    backgroundColor: '#060b16',
    cacheBust: true,
  });
  downloadBlob(new Blob([await (await fetch(image)).blob()], { type: 'image/png' }), fileName);
}

export function exportProfileToJson(
  profile: PlayerProfile,
  matches: MayhemMatch[],
  checkpoint: SyncCheckpoint | null,
): void {
  const bundle: ExportBundle = {
    version: 1,
    exportedAtMs: Date.now(),
    profile,
    matches,
    checkpoint,
  };
  downloadBlob(
    new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' }),
    `${profile.riotId.replace(/[\\/:*?"<>|]/g, '_')}.json`,
  );
}

function downloadBlob(blob: Blob, fileName: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = fileName;
  anchor.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 0);
}

export function parseImportedBundle(text: string): ExportBundle {
  const bundle = JSON.parse(text) as ExportBundle;
  if (bundle.version !== 1 || !bundle.profile?.profileKey || !Array.isArray(bundle.matches)) {
    throw new Error('JSON 档案格式无效。');
  }
  return bundle;
}
