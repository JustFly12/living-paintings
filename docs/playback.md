# Local playback pilot

Run from the checkout with Python 3.9+ and system timezone data. The simulator shows **synthetic image labels**, including its original placeholders. It uses a disposable SQLite journal and can run offline.

```sh
python3 -m playback simulate
python3 -m playback simulate --output /tmp/living-paintings-week.csv
python3 -m unittest discover -s tests -v
```

The [example timeline](../examples/seven-day-timeline.csv) covers 30 November through 6 December 2026 in Prague. It shows two pinned originals, a restart and replay, quiet hours as the reveal expires, and three chapter stills with an away period between the first two. The sleeping version stays through Thursday night. Friday uses a neutral morning image from newly supplied synthetic artwork LP04 because the forecast has expired.

Use a fresh database path to try playback manually. Each command reopens the same journal.

```sh
python3 -m playback tick --manifest examples/synthetic-v1.json --db /tmp/lp-pilot.sqlite3 --at 2026-11-30T08:00:00+01:00
python3 -m playback tick --manifest examples/synthetic-v1.json --db /tmp/lp-pilot.sqlite3 --at 2026-11-30T13:00:00+01:00
python3 -m playback back --db /tmp/lp-pilot.sqlite3
python3 -m playback current --db /tmp/lp-pilot.sqlite3
```

A tick accepts an offset-aware timestamp and uses the configured local timezone. The CLI accepts a slot during its scheduled local minute and handles it once, including across restart. After an outage, call the next matching slot. Missed slots leave the chapter cursor where it was. Back walks the images that were shown, Current returns to the scheduled image, and the next automatic display change ends browsing. Timeline rows show the visible image, reason, chapter position and number of recorded display changes.

## Pilot choices

Edit the [synthetic manifest](../examples/synthetic-v1.json) to try different settings.

| Setting | Trial behavior |
| --- | --- |
| Schedule | Configure local `HH:MM` slots and their time-of-day tags. Weekdays run from Monday (0) through Sunday (6). The example has up to three opportunities a day and only one on Tuesday and Friday. Holds can produce fewer actual changes. |
| Reveal and quiet hours | The reveal allows only eligible originals pinned by local date and time until its configured end. Quiet uses local wall time and can cross midnight. Away windows use offset-aware timestamps. Window starts are included and ends excluded. Both pause automatic changes and chapter progress. |
| Bedtime | The last evening slot can choose an eligible sleeping image of the current scheduled painting. If that painting has no match, the display holds. |
| Story | Start a named chapter on a configured weekday or, with `weather_chapter`, when the coming three days share a fresh forecast tag. Once active, the chapter retains its order across manifest changes. Fixed and bedtime slots can interrupt it. Missing or unapproved chapter images hold at the same position. This pilot plays each chapter ID once. |
| Weather | `tick --forecast FILE` accepts JSON with `fetched_at` (an offset-aware timestamp) and `by_day` (local ISO dates mapped to tags). Prefer fresh matches. If the cache is more than six hours old by default, absent or unmatched, use a suitable neutral image or hold. |
| Frequency | Defaults to a 20% Easter egg draw when both egg and ordinary images qualify in the same automatic slot. A single available pool remains eligible. Within the chosen pool, use the mean of the visible personas’ less/normal/more weights and discount images shown in the past five display changes. Fixed slots and chapters bypass these preferences. |

The manifest must explicitly set `approved` to the JSON boolean `true` for each eligible asset. Local availability is also a boolean. The journal stores the selection reason with every new history entry. Older journals retain their entries with an empty reason. The pilot covers selection and its journal. Snapshot delivery, real image files, device scheduling, panel refresh confirmation and physical controls are later integration work.
