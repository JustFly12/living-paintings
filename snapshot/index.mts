import { createHash } from 'node:crypto';
import { object, string, validateManifest } from './manifest.mts';

export type IndexAsset = { id: string; sha256: string; bytes: number };
export const digestPattern = /^[0-9a-f]{64}$/;

export function requireValue(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

export function digest(value: unknown, name: string): string {
  const hash = string(value, name);
  requireValue(hash.length === 64 && digestPattern.test(hash), `Invalid ${name} SHA256`);
  return hash;
}

export function sha256(bytes: Buffer) {
  return createHash('sha256').update(bytes).digest('hex');
}

export function parseJSON(bytes: Buffer): unknown {
  return JSON.parse(new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes));
}

export function readIndex(bytes: Buffer): { manifestSha256: string; assets: Map<string, IndexAsset> } {
  const index = object(parseJSON(bytes), 'index', ['schema', 'manifestSha256', 'assets']);
  requireValue(index.schema === 1, 'Unsupported index schema');
  const assets = new Map<string, IndexAsset>();
  requireValue(Array.isArray(index.assets), 'Invalid index assets');
  for (const value of index.assets) {
    const asset = object(value, 'index asset', ['id', 'sha256', 'bytes']);
    const id = string(asset.id, 'index asset ID');
    const hash = digest(asset.sha256, `index asset ${id}`);
    requireValue(typeof asset.bytes === 'number' && Number.isSafeInteger(asset.bytes) && asset.bytes >= 0,
      `Invalid byte length for index asset ${id}`);
    requireValue(!assets.has(id), `Duplicate index asset ID ${id}`);
    assets.set(id, { id, sha256: hash, bytes: asset.bytes });
  }
  return { manifestSha256: digest(index.manifestSha256, 'index manifest hash'), assets };
}

export function checkManifest(bytes: Buffer, indexAssets: Map<string, IndexAsset>) {
  const { manifest, assets } = validateManifest(parseJSON(bytes));
  for (const asset of assets.values()) {
    requireValue(asset.approved === true, `Asset ${asset.id} must be approved`);
  }
  requireValue(assets.size === indexAssets.size && [...assets.keys()].every((id) => indexAssets.has(id)),
    'Index and manifest asset IDs differ');
  return string(object(manifest.schedule, 'schedule').timezone, 'schedule timezone');
}
