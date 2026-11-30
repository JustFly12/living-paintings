import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { cropPixels, validateReference } from '../persona-references.ts';

test('normalized bounds cover the intended source pixels', () => {
  assert.deepEqual(cropPixels([0.1, 0.2, 0.6, 0.8], 101, 51), { x: 10, y: 10, width: 51, height: 31 });
  assert.throws(() => cropPixels([0.5, 0.2, 0.1, 0.8], 100, 100));
});

test('source provenance must match the recorded revision and hash', () => {
  const entry = { painting_id: 'LP02', source_revision: 'r1', source_sha256: 'abc', crop_normalized: [0, 0, 1, 1] };
  assert.doesNotThrow(() => validateReference(entry, 'LP02', 'r1', 'abc'));
  assert.throws(() => validateReference(entry, 'LP02', 'r1', 'different'));
  assert.throws(() => validateReference(entry, 'LP02', 'r2', 'abc'));
});

test('private index rejects altered crop bytes', async () => {
  const { mkdtempSync, mkdirSync, writeFileSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { createHash } = await import('node:crypto');
  const { loadPersonaReferences } = await import('../persona-references.ts');
  const root = mkdtempSync(join(tmpdir(), 'persona-test-'));
  const digest = (s: string) => createHash('sha256').update(s).digest('hex');
  try {
    mkdirSync(join(root, 'private/references'), { recursive: true });
    mkdirSync(join(root, 'private/persona-references'));
    writeFileSync(join(root, 'private/references/source.png'), 'source');
    writeFileSync(join(root, 'private/persona-references/crop.png'), 'crop');
    const entry = { path:'private/persona-references/crop.png', sha256:digest('crop'), painting_id:'LP02', source_revision:'r1', source_path:'private/references/source.png', source_sha256:digest('source'), crop_normalized:[0,0,1,1], reuse:'cameo', use_note:'fixture' };
    writeFileSync(join(root, 'pilot-manifest.json'), JSON.stringify({ paintings:[{id:'LP02',personas:[{id:'LP02:lime'}],revisions:[{id:'r1',reference:{path:entry.source_path,sha256:entry.source_sha256}}]}] }));
    writeFileSync(join(root, 'private/persona-references/index.json'), JSON.stringify({schema_version:1,references:{'LP02:lime':entry}}));
    assert.equal(loadPersonaReferences(root).references['LP02:lime'].reuse, 'cameo');
    writeFileSync(join(root, entry.path), 'altered');
    assert.throws(() => loadPersonaReferences(root));
  } finally { rmSync(root, {recursive:true,force:true}); }
});

test('crop at origin preserves the requested pixels', async () => {
  const { execFileSync } = await import('node:child_process');
  const { mkdtempSync, rmSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { cropImage } = await import('../persona-references.ts');
  const root = mkdtempSync(join(tmpdir(), 'persona-pixels-'));
  try {
    const src = join(root, 'src.png'), out = join(root, 'out.png');
    execFileSync(process.env.PERSONA_PYTHON || 'python3', ['-c', "from PIL import Image; import sys; im=Image.new('RGB',(10,10),'blue'); im.putpixel((0,0),(255,0,0)); im.save(sys.argv[1])", src]);
    cropImage(src, out, {x:0,y:0,width:5,height:5});
    const actual = execFileSync(process.env.PERSONA_PYTHON || 'python3', ['-c', "from PIL import Image; import sys; print(Image.open(sys.argv[1]).getpixel((0,0)))",out],{encoding:'utf8'}).trim();
    assert.equal(actual, '(255, 0, 0)');
  } finally { rmSync(root,{recursive:true,force:true}); }
});
