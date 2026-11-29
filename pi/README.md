# Raspberry Pi preflight

From the checkout, run the offline preflight as the account that will run
playback. Use an existing data directory on the intended volume and the Python
interpreter that playback will use. The TypeScript runner requires Node.js
22.18 or later in the 22.x line. Playback requires Python 3.9 or later with
SQLite support. The preflight uses Node and Python standard libraries.
[Node.js TypeScript support](https://nodejs.org/docs/latest-v22.x/api/typescript.html)

```sh
node pi/preflight.mts --data-root "$FRAME_DATA_ROOT"
node pi/preflight.mts --data-root "$FRAME_DATA_ROOT" --python "$FRAME_PYTHON" \
  --min-free-gib 4 --reference-time "$INDEPENDENT_TIME" --device "$PANEL_DEVICE"
```

For the second command, set `INDEPENDENT_TIME` to a fresh timestamp copied from
a trusted independent source, in ISO format with seconds and an explicit
offset. Set `PANEL_DEVICE` to a locally verified absolute device path. The
`--device` option is repeatable. Omit it until you have verified the relevant
paths. Pass a trusted Python executable path or command name. The probe uses
isolated Python startup, which disables user-site package discovery. Point
`--python` at the intended virtual environment if it holds the driver.

| Check | What it reports |
| --- | --- |
| Data root and space | Directory access flags and free space available to an unprivileged user on that filesystem. The 4 GiB default is a pilot allowance for about 3.52 GiB of active, preceding and staging panel assets at the 200-painting estimate. Replace the default with a measured budget when available. [Storage estimate](../docs/architecture.md#space-budget-for-200-paintings) |
| Runtime and clock | Node version and platform, Python version and SQLite import, host timestamp and timezone. The clock comparison allows up to 300 seconds of absolute difference. It needs a reference supplied at run time. |
| Pi and driver | Linux device-tree model where available and Python's ability to locate the `inky` module. The probe locates `inky` without importing it. |
| Device indicators | Character-device type and read/write permission flags for explicitly supplied paths. The check uses file metadata and permission queries. |

The CLI reports `PASS`, `WARN` and `FAIL`. Exit status 0 means the checks
ran without a failure, including runs with warnings. Status 1 means a check
failed and status 2 means the command arguments were invalid. Read each
warning before relying on the result. The preflight makes no application-data
writes, opens no configured device and uses no network. Clock retention after
power loss, wiring, panel refresh and real button input are bench acceptance
cases. [Pilot acceptance cases](../2026-11-29-living-paintings.md)

## Mac dry-run

```sh
fixture="$(mktemp -d)"
node pi/preflight.mts --data-root "$fixture" --min-free-gib 0
rmdir "$fixture"
node --test pi/preflight.test.mts
```

Verified on 29 November 2026 with macOS arm64, Node.js 22.23.3 and Python
3.9.6. The test suite uses disposable directories, a synthetic Linux
device-tree model, a fixed clock comparison and the OS-provided null device
as a character-device fixture. On a Mac, expect a Pi identity warning and
warnings for omitted device paths and the independent clock reference.

## Activate a published snapshot locally

Use Node.js 22.18 or newer in the 22.x line. Supply a complete revision
directory from a local or mounted publication. Its basename is the SHA-256
of its exact `index.json` bytes. Set `FRAME_DATA_ROOT` to a private writable
directory on the Pi's local data volume. Sync and rollback verify the
schedule timezone with Python 3.9 or newer and its installed timezone data.
They use `python3` by default. Pass `--python "$FRAME_PYTHON"` to either
command when playback uses a different executable.

```sh
SNAPSHOTS="$FRAME_DATA_ROOT/snapshots"
node pi/sync.mts sync --source "$PUBLISHED_REVISION_DIR" --store "$SNAPSHOTS"
node pi/sync.mts current --store "$SNAPSHOTS"
node pi/sync.mts resolve --store "$SNAPSHOTS" --id "$IMAGE_ID"
node pi/sync.mts rollback --store "$SNAPSHOTS"
```

`sync`, `current`, and `rollback` print the absolute path to the active
`manifest.json`. Pass that path to the scheduler and give playback its
own journal path. `resolve` checks the stored asset's SHA-256 and byte
length before printing its local path. This works with image IDs from
the playback journal even if they have since left the active manifest.

```sh
MANIFEST="$(node pi/sync.mts current --store "$SNAPSHOTS")" &&
  python3 -m playback tick --manifest "$MANIFEST" \
    --db "$FRAME_DATA_ROOT/playback.sqlite" --at "$SLOT_TIMESTAMP"
```

Sync checks the index and manifest digests, approval, schedule references,
image IDs, byte counts and all image hashes. A SQLite transaction records
the current and preceding verified revisions and historical image bindings.
Sync stages each revision on the destination volume before activation.
A failed or interrupted transfer leaves the last activation visible. A
retry clears abandoned staging directories and can repair a damaged local
copy from a complete publication. Reusing the active revision returns the
same path when its local files still verify. Rollback verifies the previous
revision before activation. The journal stays at its own path throughout.

Use a new image ID when pixel bytes change. The store binds every activated
ID to its original bytes, including IDs from older revisions. Keep
`snapshots.sqlite` and the `revisions/` directory together. Completed installs
stay on disk for historical image resolution, and disk use grows with
publications. Budget for the installed collection and another full revision
during sync. This local flow uses the supplied directory as its source.
It can be exercised without a Pi or network connection.

Commands return 1 for an operational failure and 2 for invalid arguments.
Node 22 may emit an experimental SQLite warning on stderr. To run the
synthetic sync tests from the checkout:

```sh
node --test pi/sync.test.mts
```

## Pull a revision over HTTPS

Run this command from the checkout as the playback account. Set
`FRAME_ORIGIN` to the HTTPS origin, for example `https://frame.example.org`.
Set `FRAME_TOKEN_FILE` to a private regular file containing the device’s
Bearer token. Use mode `0600` when the playback account owns the file.

```sh
SNAPSHOTS="$FRAME_DATA_ROOT/snapshots"
node pi/pull.mts --origin "$FRAME_ORIGIN" --token-file "$FRAME_TOKEN_FILE" \
  --store "$SNAPSHOTS"
```

The pull verifies the certificate and server name using Node’s default
trust roots. For a private certificate authority, pass `--ca "$FRAME_CA_PEM"`.
Pass `--python "$FRAME_PYTHON"` to select playback’s Python interpreter.
The token travels in the Authorization header. The client refuses HTTP and
redirects. Keep the token file outside the checkout and snapshot store.

The command prints the same active manifest path as `sync current`.
It fetches the current revision pointer, then verifies its index, manifest
and assets before activating it in the local store. When the current
revision still verifies, only the pointer is fetched. Matching assets in
installed revisions are copied and verified by SHA-256 and length. The
client downloads missing or damaged copies. One process at a time polls
and stages a revision for the same store.

Each request has a 30-second timeout. The pointer is limited to 4 KiB, the
index and manifest to 16 MiB each, and each asset to 64 MiB. Asset downloads
stream directly to a private staging directory on the store’s volume.
If a pull fails, the last active snapshot stays available. Run the same
command again once the origin comes back. The playback journal remains
local to playback. Use `sync rollback` with the same store to restore the
preceding verified revision offline.

The synthetic HTTPS tests use `openssl` and an ephemeral loopback listener.

```sh
node --test pi/pull.test.mts
```
