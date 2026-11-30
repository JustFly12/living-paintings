# Back up and restore the local curator studio

Run these commands from the Living Paintings checkout with Node.js 22.18 or newer. Choose two new directory paths under an existing parent you control. Keep the directories outside the project checkout and on a local volume with enough space for the files and a second restored copy.

## Make a backup

Stop the curator studio with Ctrl+C and let any image import, review, intake or frame preparation finish. Keep the catalogue idle until the backup command returns. An idle SQLite connection can stay open. SQLite's backup API includes committed WAL changes, and the command checks for changes to the catalogue and databases during the copy. [Node.js SQLite backup API](https://nodejs.org/download/release/v22.18.0/docs/api/sqlite.html#sqlitebackup-sourcedb-destination-options)

```sh
node admin/recovery.mts backup \
  --project "$PWD" \
  --destination /absolute/path/to/curator-backup
```

The command prints the completed path. Each backup includes the intake manifest, referenced originals and corrected references, candidate masters, individual decisions and notes, story feedback, saved schedule, and completed revisions under `private/revisions/`. When present, it also includes the persona index and its indexed PNG references, plus saved generation briefs under `private/generation/<plan>/<scene>.json`, including briefs that have not been imported. Review and schedule SQLite files appear when the project has created them. The `backup.json` inventory records each file's byte count and SHA-256. Files and directories use private permissions.

The backup contains curator data. Keep it on a volume with appropriate access controls and use an encrypted volume if it may leave your custody. The command reads only managed catalogue files. Generation scratch files, environment files, credentials, repository code and the Pi's playback history are separate. Copy the whole backup directory to retain its inventory.

## Restore into a disposable directory

```sh
node admin/recovery.mts restore \
  --backup /absolute/path/to/curator-backup \
  --destination /absolute/path/to/restored-catalogue

node admin/server.ts \
  --catalog /absolute/path/to/restored-catalogue/pilot-manifest.json \
  --private-dir /absolute/path/to/restored-catalogue/private \
  --port 4180
```

Restore checks inventory hashes, SQLite integrity, catalogue media references, indexed persona source and crop hashes, generation brief identity, imported candidates’ recorded brief hashes and prepared snapshot asset references. A successful restore prints the new directory path. Both commands reject an existing destination. An interrupted command may leave an adjacent `.lp-recovery-*` staging directory. After confirming the command has stopped, remove its staging directory and use a new destination for the retry.

Open [the restored studio](http://127.0.0.1:4180/). Check an original and its corrected reference, an individual decision and note, a whole-story note and the saved schedule. Open **Schedule → Prepare frame library** with the restored studio when its selections are currently eligible. The restored `private/revisions/` tree can also supply a disposable [Pi sync rehearsal](../pi/README.md#activate-a-published-snapshot-locally).

## Verification

On 30 November 2026, the synthetic rehearsal restored committed review state from an open WAL database, whole-story feedback, a date override and a prepared revision that was reproduced from the restored studio. Byte damage, a missing snapshot file, an existing destination and a symlink were rejected. Synthetic checks also cover indexed persona crops, saved generation briefs, excluded scratch files, damaged crops, invalid briefs and symlinked plan directories. Run the same regression with `node --test admin/tests/recovery.test.ts`.
