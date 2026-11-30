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

## Editable calendar

With `schedule.calendar`, the frame uses each date's override when present.
Other dates use the weekday default or the weekend and Czech public holiday
default, in Europe/Prague local time. The scheduler calculates Good Friday
and Easter Monday locally and includes the fixed Czech holidays. [Czech holidays law](https://e-sbirka.gov.cz/eli/cz/sb/2000/245/2026-05-13)

A calendar slot can pin a published image or use `auto`. At a legacy slot's
time and weekday, `auto` reuses its period and bedtime setting. Otherwise the
time selects morning before 12:00, day from 12:00, or evening from 18:00. Reveal,
quiet hours, away periods and chapter progress follow the regular playback
rules. Manifests without a calendar use the legacy slots directly.

Activating an updated revision changes upcoming slots. The local journal
retains the pictures already displayed and the Back and Current browsing
position. A replay of an already processed slot stays a duplicate across
restarts. The [snapshot rehearsal](../snapshot/README.md) covers publishing,
interrupted sync, retry and local history lookup.

### Seasonal and weather-specific art

Brief-based imports preserve the exact weather condition, including dense fog, thunderstorms and snowstorms. Automatic variations and bedtime images match the local meteorological season when one is supplied. The studio groups dawn and morning into the morning slot, daylight through afternoon into the day slot, and sunset through night into the evening slot. Explicit picture selections still take precedence. The pilot accepts a supplied forecast by date. Live Prague weather and hour-specific condition mapping remain deployment work.
