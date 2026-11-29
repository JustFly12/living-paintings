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
