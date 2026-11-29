import { execFile } from 'node:child_process';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { Media } from './catalogue.ts';

const run = promisify(execFile);

export function hasPhotoPreview(media: Media | undefined): boolean {
  return Boolean(media && (media.type !== 'image/heic' || process.platform === 'darwin'));
}

export async function photoBytes(media: Media, thumbnail: boolean): Promise<{ body: Buffer; type: string }> {
  if (process.platform === 'darwin' && (media.type === 'image/heic' || thumbnail)) {
    const dir = await mkdtemp(join(tmpdir(), 'lp-admin-image-'));
    try {
      const output = join(dir, 'preview.jpg');
      const args = ['-s', 'format', 'jpeg'];
      if (thumbnail) args.push('-Z', '160');
      else args.push('-Z', '1800');
      try {
        await run('/usr/bin/sips', [...args, media.path, '--out', output], { timeout: 12_000 });
        return { body: await readFile(output), type: 'image/jpeg' };
      } catch (error) {
        if (media.type === 'image/heic') throw error;
      }
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  }
  return { body: await readFile(media.path), type: media.type };
}
