# Local curator admin

From the Living Paintings checkout, run the following with Node.js 22.18 or newer.
There are no npm dependencies to install.

```sh
npm --prefix admin start
```

Open [Artwork review](http://127.0.0.1:4177/). Use the printed `127.0.0.1` address
and stop the server with Ctrl+C. Node 22 may display a warning for built-in SQLite.

## Review artwork

1. Import returned masters with the [preparation CLI](../docs/preparation.md).
2. Pick a painting and a candidate. Use **Pending**, **Approved**, and
   **Rejected** to filter that painting's review queue. Chapter candidates are
   grouped and sorted by their numeric moment. Independent variations and those
   tagged `bedtime`, `sleep` or `sleeping` have their own queue section.
3. Compare the corrected reference and the generated image side-by-side. Switch
   to **Source photograph** to see the intake photo. Select an image to view it
   in a separate tab. On macOS, the server uses `sips` for HEIC browser previews.
4. Read **Image intent** for the intended scene, context, visible characters
   and deliberate Easter egg details when recorded. Open **Generation details**
   to see the source revision, model and prompt reference.
5. Enter an optional curator note and select **Use on frame** or **Leave out**.
   Use on frame makes the image eligible once the frame receives the updated
   library and its schedule selects it. Leave out excludes it from the next
   library. The saved decision and note appear as read-only text. Choose
   **Edit decision** to change them or **Next pending image** to continue.

The app uses `pilot-manifest.json`, the ignored `private/` art tree and the same
`private/preparation/review.sqlite3` as the CLI. An empty catalogue read does
not create a database. A decision changes only the candidate's decision and note.
A review from an outdated form returns a conflict with a link to the latest
candidate. Approval requires both the matching corrected reference and the
master to be available. LP03 is labelled **Originals only**. Its original and
corrected reference can be viewed without review controls.

The server listens only on `127.0.0.1`, checks the request host and origin, and
resolves media through the catalogue or master digest beneath the configured
private directory. This is a single-user local service. Keep it on the Mac and
avoid forwarding the port.

### Review a whole story

Selecting Mermaid in the collection opens its three moments together when the current filter includes the story. Choose **Whole story** above the decision filters to return from an individual image. All
imported moments appear in order, with each version's review status. Retries and
alternates appear under their moment. Select any thumbnail to open its
individual review. Standalone bedtime remains in the independent queue.

Choose **Add story feedback** to comment on continuity, pacing or the sequence.
After saving, use **Edit story feedback** to revise it. The SQLite catalogue
stores one note per painting and chapter. Saving it leaves each candidate's
decision and note as recorded. If an edit conflicts, open the latest feedback.

## Timeline

[Playback timeline](http://127.0.0.1:4177/timeline) displays the checked-in
[seven-day simulation](../examples/seven-day-timeline.csv). It groups events by
local day and labels reveal, pinned, automatic, story, bedtime, quiet and away
slots. Pick a day to show its events, or choose **All days** for the full week. Select a thumbnail to open the image. Captions identify representative artwork and cases where only the original reference is available. **Held** marks a slot where the existing image stays on display.

Within artwork review and within history, switching views updates the page in place. Browser Back and Forward restore earlier views. A draft survives switching between the reference and source photograph in the same tab.

## Verify with a separate catalogue

```sh
npm --prefix admin test
node admin/server.ts --catalog /path/to/fixture/pilot-manifest.json \
  --private-dir /path/to/fixture/private --port 4180
```

The tests use Python 3.9 or newer to import synthetic images through the real CLI
and verify review writes in a disposable SQLite catalogue. They also use live
loopback requests to test access controls, stored decisions, the empty state and
the timeline. Paths in a fixture manifest are relative to the manifest and must
resolve into its designated private directory.

With Playwright and Google Chrome installed, run the browser navigation regression from the project root with `node --test admin/tests/navigation.browser.mts`. It starts its own disposable studio.
