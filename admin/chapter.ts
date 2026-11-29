import { randomUUID } from 'node:crypto';
import type { DatabaseSync } from 'node:sqlite';
import { openReviews } from './catalogue.ts';

export type ChapterFeedback = { note: string; version: string };
export const chapterNoteLimit = 1200;
export const newFeedbackVersion = 'new';

function hasFeedbackTable(db: DatabaseSync): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_schema WHERE type = 'table' AND name = 'chapter_feedback'").get());
}

export function loadChapterFeedback(privateDir: string, painting: string, chapter: string): ChapterFeedback | undefined {
  const db = openReviews(privateDir, true);
  if (!db) return;
  try {
    if (hasFeedbackTable(db)) {
      return db.prepare('SELECT note, version FROM chapter_feedback WHERE painting_id = ? AND chapter = ?')
        .get(painting, chapter) as ChapterFeedback | undefined;
    }
  } finally {
    db.close();
  }
}

export function writeChapterFeedback(privateDir: string, painting: string, chapter: string, version: string, note: string): boolean {
  const db = openReviews(privateDir, false);
  if (!db) return false;
  try {
    const nextVersion = randomUUID();
    if (version === newFeedbackVersion) {
      db.exec(`CREATE TABLE IF NOT EXISTS chapter_feedback (
        painting_id TEXT NOT NULL, chapter TEXT NOT NULL, note TEXT NOT NULL, version TEXT NOT NULL,
        PRIMARY KEY (painting_id, chapter)
      )`);
      const result = db.prepare(`INSERT INTO chapter_feedback (painting_id, chapter, note, version) VALUES (?, ?, ?, ?)
        ON CONFLICT (painting_id, chapter) DO NOTHING`).run(painting, chapter, note, nextVersion);
      return result.changes === 1;
    }
    if (!hasFeedbackTable(db)) return false;
    const result = db.prepare(`UPDATE chapter_feedback SET note = ?, version = ?
      WHERE painting_id = ? AND chapter = ? AND version = ?`).run(note, nextVersion, painting, chapter, version);
    return result.changes === 1;
  } finally {
    db.close();
  }
}
