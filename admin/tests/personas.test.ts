import { test } from 'node:test';
import { strict as assert } from 'node:assert';
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createHash } from 'node:crypto';
import { renderPersonas, personaMedia } from '../personas.ts';

test('gallery displays verified private crops and rejects altered or escaping files', () => {
  const root = mkdtempSync(join(tmpdir(), 'persona-gallery-'));
  const privateDir = join(root, 'private'); const catalog = join(root, 'catalog.json');
  const locations = { catalog, privateDir, timeline: join(root, 'timeline.csv') };
  const digest = (s: string) => createHash('sha256').update(s).digest('hex');
  try {
    mkdirSync(join(privateDir, 'references'), {recursive:true}); mkdirSync(join(privateDir, 'persona-references'));
    writeFileSync(join(privateDir, 'references/source.png'), 'source'); writeFileSync(join(privateDir, 'persona-references/crop.png'), 'crop');
    const entry = {path:'private/persona-references/crop.png',sha256:digest('crop'),painting_id:'LP02',source_revision:'r1',source_path:'private/references/source.png',source_sha256:digest('source'),crop_normalized:[0,0,1,1],reuse:'cameo',use_note:'Water is context.'};
    writeFileSync(catalog,JSON.stringify({schema_version:1,paintings:[{id:'LP02',name:'Sea',personas:[{id:'LP02:lime',name:'Lime',description:'Fish'}],revisions:[{id:'r1',reference:{path:entry.source_path,sha256:entry.source_sha256}}]}]}));
    writeFileSync(join(privateDir,'persona-references/index.json'),JSON.stringify({schema_version:1,references:{'LP02:lime':entry}}));
    assert.match(renderPersonas(locations), /Lime/); assert.match(renderPersonas(locations), /Water is context/);
    assert.equal(personaMedia(locations,'LP02:lime')?.type,'image/png');
    rmSync(join(privateDir,'persona-references/crop.png')); symlinkSync(join(root,'outside.png'),join(privateDir,'persona-references/crop.png')); writeFileSync(join(root,'outside.png'),'crop');
    assert.equal(personaMedia(locations,'LP02:lime'),undefined);
  } finally {rmSync(root,{recursive:true,force:true});}
});

test('gallery handles a checkout without private references', () => {
  const root = mkdtempSync(join(tmpdir(),'persona-empty-'));
  try {
    const catalog=join(root,'catalog.json'), privateDir=join(root,'private');
    writeFileSync(catalog,JSON.stringify({schema_version:1,paintings:[]}));
    const locations={catalog,privateDir,timeline:join(root,'timeline.csv')};
    assert.match(renderPersonas(locations),/unavailable/);
    assert.equal(personaMedia(locations,'LP02:lime'),undefined);
  } finally {rmSync(root,{recursive:true,force:true});}
});
