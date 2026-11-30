# Plan a batch of generation jobs

Run from the checkout root with Node 22.18 or newer. Keep scene plans with
personal story details in `private/`. The planner checks the intake manifest,
the original photo and corrected reference hashes, and any referenced private
masters. It reads the review catalogue in one read-only snapshot when preparing
a retry or story. Output is one JSON brief per requested scene under
`private/generation/PLAN-ID/`.

## Rehearse an explicit plan

[Example plan](example-plan.json) requests a spring rain variation in daylight
for Card Table, a retry of the rejected Mermaid M1, and an optional Card Table
scene with Amber as a tiny fish on the back of a card. These are planning
examples. Use a private copy to choose which entries to run and tailor the
descriptions. The cameo needs the verified Amber crop. Follow the
[persona reference guide](../persona-references.md) to prepare it, or remove the
cameo entry. If M1 is unavailable or its review has changed, remove the retry
entry or use an explicitly selected rejected candidate from your own catalogue.

```sh
mkdir -p private/plans
cp docs/generation/example-plan.json private/plans/spring-rain-and-m1.json
node generation/brief.ts spring-rain-and-m1 private/plans/spring-rain-and-m1.json
```

Each JSON entry supplies:

- **id, mode, painting** — use a lowercase scene ID with letters, digits or
  hyphens. Pick `variation` for an independent frame, `retry` for one rejected
  image, or `story` for each moment of a new sequence. `revision` is optional
  and defaults to the active source revision. A retry uses the rejected image's
  revision.
- **context** — add applicable `season`, `daypart` and `weather` tags. Use
  lowercase tags made of letters, digits or hyphens. Use `{}` for a
  context-neutral scene. Write the visible effects of the context under
  `visible_cues` so the review can tell whether the setting comes across.
- **personas** — list each intended visible persona by its stable manifest
  `id` and give it a `cue` describing how it appears in this scene. An empty
  list is valid. A persona from a different painting requires a crop
  explicitly cleared for cameo use and tied to its active source revision.
  The painting you are editing supplies the primary reference and brushwork.
- **visible_cues and review** — list the visible scene changes to check. Record
  a `title` and `intent` for review, and `easterEggDetail` only for a specific
  planned Easter egg.
- **retry_of or story** — a retry specifies the existing rejected candidate ID
  as `retry_of` and inherits its position if it belongs to a story. A story
  entry supplies `story: {"id":"chapter-name","position":1}`. For a revision
  use a fresh chapter ID and add `"revises":"prior-chapter-name"` on each
  entry. Give every story draft at least two contiguous moments starting at 1,
  on the same painting and source revision.

## Turn briefs into review candidates

1. Open each JSON brief. Use the corrected artwork as the primary image
   reference and the brief's **generation_instructions** as the starting
   prompt. Inspect any persona crop before using it. For a story, work through
   its moments in order and compare against the preceding draft frame as it
   becomes available.
2. For a retry, use the selected master to diagnose the change and the
   approved siblings to compare the new image with the existing sequence.
   Apply both the story note and the individual note when they are present in
   **feedback**. Each whole-story revision brief carries the original story
   note and every prior frame version's decision and note in
   **feedback.original_moments**, grouped by original story position. When
   moments move or change, check the original beat before applying any
   frame-specific feedback. The notes are private. Translate them into the
   visual instructions needed
   for the selected workflow. Keep the private brief and note text local.
3. Save each returned master under `private/inbox/`. Record the exact
   generation prompt and references used alongside it. Record the provider
   and the reported model, leaving an undisclosed version unknown. Compare
   the generated image with the brief and record only the people or creatures
   actually visible. Pass `--egg` when the planned Easter egg appears.

   ```sh
   node generation/import-scene.mts \
     --brief private/generation/spring-rain-and-m1/card-table-spring-rain.json \
     --image private/inbox/card-table-spring-rain.png --model MODEL \
     --visible LP04:dealer --visible LP04:blue-sleeves
   ```

4. Review the new pending candidate in the [curator studio](../../admin/README.md).
   A scoped retry keeps its selected rejected parent and its approved siblings
   as historical records. A whole-story revision opens under its new chapter
   ID and can be reviewed while the earlier approved sequence remains
   available. Each approval and frame publication is a separate action.

## Resume after interruption

Repeat the same planner command if the input plans, reference bytes, and
review state are unchanged. Identical briefs reuse the existing plan directory.
If notes, sources or scene instructions change, use a new plan ID so you
retain the old jobs and the exact prompts already attempted. Each plan is
written into a private staging directory and moved into place as one batch.
An interruption can leave a `.building-*` directory in `private/generation/`.
After confirming the old planner has stopped, retry from the original plan.
Inspect the completed plan directory and remove only the abandoned staging
directory when it is no longer needed.

If generation or import stops part way, use the existing briefs and saved
masters to continue only the unfinished scenes. An import with the same image
and import metadata returns the existing candidate and its decision. A fresh
image for one rejected story moment should use a targeted retry. A revised
sequence needs a deliberate new story draft and a fresh story ID.

Follow the [studio recovery guide](../../admin/recovery.md) for the catalogue,
masters, indexed persona crops, saved generation briefs and frame library.
Preserve private scene-plan inputs, unimported masters and actual provider prompt records alongside that backup. The
planner can reproduce briefs only from the same source assets, persona
references and review notes. Restore the saved briefs when the curator notes
have changed since the original generation.

```sh
node --test generation/brief.test.mts
```
