# Pilot status

## 30 November 2026 · Creative pipeline

All nine first-pass images have a curator decision, with five approved and four declined. The character gallery displays seven source portraits. Three are available for proposed cross-painting cameos. A real private planning run produced fourteen jobs, including eleven Prague weather scenes, a Card Table cameo, a spring rain variation and an opening Mermaid retry. The retry has the individual note and the two approved sibling frames. Rendering these jobs, reviewing the results, deploying hosted delivery and checking the physical frame are open. [Creative pipeline](generation-pipeline.md)

## 29 November 2026 · Initial pilot

## Verified in this checkout

| Work | Evidence |
| --- | --- |
| Four original photographs and four corrected references | Original hashes matched the supplied files in Downloads. A clean checkout recreated each corrected PNG at its recorded SHA-256. All eight files are private and ignored by Git. LP03 still shows glare. [Intake and reproduction](pilot-intake.md) |
| Local content review | Synthetic-image tests exercise pending import, explicit approval or rejection, individual retries, source-revision lineage and visible persona IDs. [Review commands](preparation.md) |
| Offline playback | A deterministic seven-day run produced 35 events. The SQLite journal survives process restarts, records selection reasons and keeps history browsing separate from chapter position. [Timeline](../examples/seven-day-timeline.csv) |
| Discovery | Existing admin source was absent from the local project locations checked. Read-only SSH confirmed host capacity and a single SSH listener. [Architecture and unresolved deployment decisions](architecture.md) |

The 33 Python tests, five TypeScript studio integration tests and nine TypeScript Pi preflight tests passed. The studio served all nine master hashes and showed every candidate pending at handoff. [First artwork review](generation/review.md) From the project root, use the Python environment documented in the intake guide.

```sh
python3 -m unittest discover -s tests -v
npm --prefix admin test
node --test pi/preflight.test.mts
python3 scripts/verify_intake.py
python3 -m playback simulate | cmp - examples/seven-day-timeline.csv
```

## Verified offline activation · 30 November 2026

The real scheduler displayed a synthetic original from the first revision. When a required file was withheld from the second revision and the publication directory was disconnected, the previous revision still served the next slot. After retry, the new image displayed. Back resolved the exact earlier bytes. Rolling back the active revision left the playback journal intact. [Run the integration test](../snapshot/offline.test.mts)

## Verified studio review · 30 November 2026

All nine generation receipts have an image-specific intent. Chrome checks in a disposable catalogue verified the three ordered Mermaid previews, saved chapter feedback, preservation of individual decisions, history filtering, browser Back and Forward, and the narrow-screen history layout. The sample week has 35 events. Its thumbnails identify illustrative scenes and original-reference fallbacks. Eleven studio integration tests, 33 Python tests and 39 Pi and snapshot tests passed. [Use the studio](../admin/README.md)

## Reviewed library and editable schedule · 30 November 2026

The first nine image reviews are complete. The local studio prepared a private revision from the four corrected originals and the approved artwork. A disposable device store verified every asset hash, ran nine scheduled changes against the prepared library, and handled Back, Back and Current before syncing again. The review decisions and private files stay on this Mac.

The studio, snapshot validator and offline scheduler support weekday and Czech weekend/holiday schedules and whole-day overrides. Headless Chrome exercised preview, save, preparation and restore-default. The integrated suites passed 26 studio and recovery tests, one Chrome workflow, 38 Python tests and 42 Pi/snapshot tests. [Open the schedule](http://127.0.0.1:4177/schedule) · [Studio guide](../admin/README.md#schedule-pictures)

The local recovery drill restored the private catalogue, all nine review records and the prepared frame revision to a fresh directory. Preparing the library again reused the restored revision. [Local recovery instructions](../admin/recovery.md)

## Authenticated delivery rehearsal · 30 November 2026

An HTTPS service on this Mac delivered one assigned revision from a restored copy of the private catalogue to a disposable device store. The device verified every image digest and repeated the pull. A synthetic rehearsal exercised interruption, continued playback, retry and local browsing through the same server and device commands. The studio also passed a browser test that added a prefilled slot, selected its hour and minute and saved the day. [Run the delivery rehearsal](../snapshot/delivery.md)

Hosted curator access, deployment of the delivery service, a verified off-host restore, and the physical Pi, panel and buttons remain open. The captured timeline uses synthetic assets. A physical week and a network interruption during real sync still need separate evidence. The [implementation checklist](../2026-11-29-living-paintings.md) tracks those gates.
