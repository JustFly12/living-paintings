import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { loadCandidates, loadPaintings } from '../catalogue.ts';
import { renderReview } from '../views.ts';

test('shows editorial intent from all nine generation receipts without attaching it to a different master', async () => {
  const privateDir = await mkdtemp(join(tmpdir(), 'lp-intent-test-'));
  try {
    await mkdir(join(privateDir, 'preparation'));
    const db = new DatabaseSync(join(privateDir, 'preparation', 'review.sqlite3'));
    try {
      db.exec('CREATE TABLE candidates (id TEXT, metadata TEXT, decision TEXT, review_note TEXT)');
      const insert = db.prepare("INSERT INTO candidates (id, metadata, decision) VALUES (?, ?, 'pending')");
      for (const label of ['C1', 'C2', 'C3', 'C4', 'C5', 'M1', 'M2', 'M3', 'B1']) {
        const promptVersion = `docs/generation/2026-11-29/${label}.json`;
        const receipt = JSON.parse(await readFile(new URL(`../../${promptVersion}`, import.meta.url), 'utf8'));
        const metadata = {
          painting_id: receipt.painting_id, source_revision: receipt.source_revision,
          personas: receipt.personas, context_tags: receipt.context_tags, chapter: receipt.chapter, position: receipt.position,
          easter_egg: receipt.deliberate_easter_egg, master_sha256: receipt.master_sha256, master_path: 'fixture.png',
          prompt_version: promptVersion, model: receipt.generator,
        };
        insert.run(receipt.candidate_id, JSON.stringify(metadata));
        if (label === 'C4') insert.run('unmatched-fixture', JSON.stringify(metadata));
      }
    } finally {
      db.close();
    }

    const catalog = fileURLToPath(new URL('../../pilot-manifest.json', import.meta.url));
    const locations = { catalog, privateDir, timeline: '' };
    const paintings = loadPaintings(catalog);
    const candidates = loadCandidates(privateDir);
    const render = (candidate: (typeof candidates)[number]) => {
      const painting = paintings.find((item) => item.id === candidate.painting_id)!;
      return renderReview(locations, paintings, [candidate], painting, 'pending', candidate, 'reference', false);
    };
    const receiptCandidates = candidates.filter((candidate) => candidate.id !== 'unmatched-fixture');
    assert.equal(receiptCandidates.filter((candidate) => candidate.reviewIntent).length, 9);
    const winter = render(receiptCandidates.find((candidate) => candidate.reviewTitle?.startsWith('C4'))!);
    assert.match(winter, /Season<\/dt><dd>Winter/);
    assert.match(winter, /Time of day<\/dt><dd>Evening/);
    assert.match(winter, /Weather<\/dt><dd>Clear/);
    assert.match(winter, /Blue Sleeves, Dealer/);
    assert.match(winter, /candlelight/i);
    const easterEgg = render(receiptCandidates.find((candidate) => candidate.reviewTitle?.startsWith('C3'))!);
    assert.match(easterEgg, /Easter egg<\/dt><dd>.*olive.*two tiny/i);
    const middle = render(receiptCandidates.find((candidate) => candidate.reviewTitle?.startsWith('M2'))!);
    assert.match(middle, /Lime .* behind the board/);
    const unmatched = render(candidates.find((candidate) => candidate.id === 'unmatched-fixture')!);
    assert.match(unmatched, /Season<\/dt><dd>Winter/);
    assert.doesNotMatch(unmatched, /candlelight/i);
  } finally {
    await rm(privateDir, { recursive: true, force: true });
  }
});
