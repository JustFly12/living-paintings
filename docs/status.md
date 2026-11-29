# Pilot status · 29 November 2026

## Verified in this checkout

| Work | Evidence |
| --- | --- |
| Four original photographs and four corrected references | Original hashes matched the supplied files in Downloads. A clean checkout recreated each corrected PNG at its recorded SHA-256. All eight files are private and ignored by Git. LP03 still shows glare. [Intake and reproduction](pilot-intake.md) |
| Local content review | Synthetic-image tests exercise pending import, explicit approval or rejection, individual retries, source-revision lineage and visible persona IDs. [Review commands](preparation.md) |
| Offline playback | A deterministic seven-day run produced 35 events. The SQLite journal survives process restarts, records selection reasons and keeps history browsing separate from chapter position. [Timeline](../examples/seven-day-timeline.csv) |
| Discovery | Existing admin source was absent from the local project locations checked. Read-only SSH confirmed host capacity and a single SSH listener. [Architecture and unresolved deployment decisions](architecture.md) |

The integrated suite passed 33 tests. From the project root, use the Python environment documented in the intake guide.

```sh
python3 -m unittest discover -s tests -v
python3 scripts/verify_intake.py
python3 -m playback simulate | cmp - examples/seven-day-timeline.csv
```

## Next milestone

Generate the five independent LP04 masters against its corrected reference, then generate the three LP02 chapter moments in order and a separate sleeping candidate. Import the actual results with prompt and model provenance and record the curator's decisions. [Briefs and visual acceptance criteria](content-pilot.md)

Hosted admin, authenticated snapshot delivery, a verified off-host restore, and the physical Pi, panel and buttons remain open. The captured timeline uses synthetic assets. A physical week and a network interruption during real sync still need separate evidence. The [implementation checklist](../2026-11-29-living-paintings.md) tracks those gates.
