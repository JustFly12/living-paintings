# Pilot status · 29 November 2026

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

## Next milestone

Review the five LP04 variations, the three LP02 chapter moments, and the separate bedtime scene in the [local curator studio](../admin/README.md). The [review register](generation/review.md) links each comparison. Once the curator chooses candidates, prepare the approved panel derivatives and an authenticated snapshot. The [Pi preflight](../pi/README.md) is ready for a first bench run.

Hosted admin, authenticated snapshot delivery, a verified off-host restore, and the physical Pi, panel and buttons remain open. The captured timeline uses synthetic assets. A physical week and a network interruption during real sync still need separate evidence. The [implementation checklist](../2026-11-29-living-paintings.md) tracks those gates.
