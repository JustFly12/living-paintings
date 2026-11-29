# Publish a local snapshot

Run the publisher with Node.js 22.18 or newer. It reads the intake catalogue,
private media and, for generated assets, the local review database. The curator
chooses the scheduler manifest and supplies a binding for each asset in it.

## Prepare the inputs

Save a manifest under `private/` using the [scheduler format](../docs/playback.md).
This example pins one original at 08:00 and lets the scheduler select an
eligible image for the afternoon slot.

```json
{
  "version": "pilot-originals-v1",
  "schedule": {
    "timezone": "Europe/Prague",
    "slots": [
      {"time": "08:00", "period": "morning", "fixed_image": "LP04-original-r1"},
      {"time": "13:00", "period": "day"}
    ]
  },
  "assets": [
    {"id": "LP04-original-r1", "painting_id": "LP04", "label": "Card Table", "kind": "original"}
  ]
}
```

Save the matching binding map as `private/display-bindings.json`.

```json
{
  "LP04-original-r1": {"kind": "original", "id": "LP04"}
}
```

An original binding selects the corrected reference from the painting’s
active intake revision. An original can be published as soon as its verified
reference exists. To include a generated image, use its playback ID as the map
key and `{"kind": "candidate", "id": "CANDIDATE_ID"}` as its value. Obtain the
candidate ID from [content preparation](../docs/preparation.md) and use its
playback kind (`variation`, `sleep`, or `story`). The candidate must match its
catalogued source revision and have an approved decision in SQLite.

Keep a display asset ID bound to the same image bytes across publications.
Assign a new display ID for a reshoot or any change to the published image file,
then update the relevant schedule references. The painting ID can stay the same.
The device uses display IDs to resolve the exact images in playback history.

The publisher checks fixed slots, reveal pins, chapter frames and named chapter
references before staging. Each selected asset must be available and must pass
the relevant catalogue and hash checks. The resulting manifest marks every
verified asset as approved. Remove unselected assets, bindings and references
before publication.

### Include the editable calendar

An optional `schedule.calendar` adds two default days and per-date overrides to
a `Europe/Prague` manifest. Keep `schedule.slots` for legacy automatic slot
policies, or set it to `[]` when there are none.

```json
{
  "weekday": [{"time": "08:00", "image": "auto"}],
  "holiday": [{"time": "10:30", "image": "LP04-original-r1"}],
  "overrides": {
    "2026-12-23": [{"time": "13:15", "image": "LP04-original-r1"}],
    "2026-12-24": []
  }
}
```

Use each local `HH:MM` time once per list. The `image` value is the reserved
`auto` choice or an exact asset ID in the same published snapshot. Overrides
use local `YYYY-MM-DD` dates and replace the entire default for that day. An
empty list skips all slots for the day. Remove an override to inherit the
default again. The publisher and Pi both validate the calendar and its image
references. See [calendar playback](../docs/playback.md#editable-calendar) for
the rules the Pi applies offline.

## Write the revision

From the repository root, save the schedule above as `private/display-manifest.json`
and run:

```sh
node snapshot/publish.mts \
  --manifest private/display-manifest.json \
  --bindings private/display-bindings.json \
  --output private/revisions
```

The command prints the absolute revision directory. An optional
`--project /path/to/project` selects the root containing `pilot-manifest.json`
and `private/`. Review decisions are read from
`private/preparation/review.sqlite3`.

The revision contains:

- `manifest.json` with scheduler settings and eligible playback assets.
- `index.json` with `schema: 1`, the manifest’s SHA-256 as `manifestSha256`
  and an `assets` list of `{id, sha256, bytes}` entries.
- `files/<sha256>` with the verified bytes for each unique asset hash.

The output directory name is the SHA-256 of the exact `index.json` bytes.
The publisher stages the files beside the destination and renames the completed
directory into place after flushing its files and directory entries. Repeating publication with the same inputs verifies and
reuses the revision. Keep the snapshot inside the private tree. To deliver it over the network, follow [Assign and serve a revision over HTTPS](delivery.md). For a mounted revision directory, use the [local Pi sync procedure](../pi/README.md#activate-a-published-snapshot-locally).

Run the publisher’s disposable fixture tests with
`node --test snapshot/tests/publish.test.mts`. The
`node --test snapshot/offline.test.mts` regression covers the publication-to-offline
playback path.
