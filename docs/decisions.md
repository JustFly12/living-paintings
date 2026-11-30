# Decisions

## 2026-11-29 · Project repository

The creator selected `~/evg-repoz/living-paintings` as the implementation checkout. Keep the vision and idea ledger at their established paths. Commit each verified unit locally, including its associated documentation. The shared knowledge base lives in the adjacent workspace directory.

## 2026-11-29 · Models for the kickoff

| Assignment | Model and effort | Reason |
| --- | --- | --- |
| Admin and host discovery | GPT-6 Luna, medium | Bounded inventory with concrete checks |
| Artwork intake | GPT-6.1 Terra, medium | Inspect painted edges, reflections and composition during correction |
| Offline selector and simulation | GPT-6.2 Sol, medium | Implement and test interacting rules, persistence and history |
| Generated image intake and review CLI | GPT-6.2 Sol, low | Bounded local catalogue with retry and provenance checks |
| Integration review | GPT-6.2 Astra, medium | Check preservation of source data, artwork approval and playback state across components. The review led to explicit approval checks and durable selection reasons. |

Select the model again when assigning a new unit. Image-generation model selection will depend on the curator's review of fidelity, sequence continuity, review effort and cost.

The coordinator integrated the changes, prepared the initial content briefs, ran independent checks and committed each unit. Future assignments below are starting choices.

## Planned assignments

| Remaining work | Initial model choice | Evidence that would justify changing it |
| --- | --- | --- |
| Write LP02 chapter beats and LP04 review rubric | GPT-6 Luna | Escalate ambiguous cast continuity to Terra with the original |
| Visually compare generated candidates and panel photos | GPT-6.1 Terra | Refer artistic approval and ambiguous source details to the curator |
| Admin integration, publication and Pi sync | GPT-6.2 Sol, medium | Use GPT-6.2 Astra for review of authorization, atomic activation and recovery across components |
| Panel driver and buttons | GPT-6.2 Sol, medium | Bench measurements and physical access are required to settle wiring and refresh behaviour |
| Rehearsal evidence and handoff | GPT-6 Luna | Use Sol to diagnose repeatable failures and Terra for visual discrepancies |

## 2026-11-29 · Local pilot and hosting target

Use local files for intake and offline simulation while the earlier admin checkout is being located. Target one Hetzner origin when the private access route, authentication and backup destination are ready. See the [architecture record](architecture.md).

## 2026-11-29 · Generation, review and TypeScript

Use TypeScript for new application and Pi tooling. The curator studio runs on the Mac through Node.js and shares the existing SQLite catalogue with preparation. Node runs the TypeScript source directly. Existing Python intake and playback tools remain operational.

| Task | Model | Reason |
| --- | --- | --- |
| Five LP04 variations, three LP02 chapter frames and bedtime | OpenAI ImageGen, built-in | Reference-guided painting edits. Use the original for every image and the preceding frame for chapter continuity. The underlying revision was unavailable. |
| Comparative inspection | GPT-6.1 Terra, medium | Compare pose, colour, crop, brushwork and visible personas across sources and candidates |
| Local review UI | GPT-6.2 Sol, high | Integrate private media, existing SQLite decisions, human review and browser behaviour |
| Pi preflight | GPT-6.2 Sol, medium | Implement and test bounded offline checks without hardware access |

## 2026-11-30 · Artwork approval and engineering dependencies

Curator approval controls eligibility of generated artwork for a frame library. Develop and test publication, device storage and offline playback against disposable synthetic catalogues while the nine real masters await review. Use separate storage for the active snapshot and the device's playback journal. GPT-6.2 Sol handled the TypeScript publisher and sync implementation; GPT-6.2 Astra reviewed their interaction.

## 2026-11-30 · Whole-story review

The curator reviews all imported versions in story order, with retries and alternates grouped under their moment. Standalone bedtime has its own individual review. The local SQLite catalogue stores one editable story note per painting and chapter. Candidate decisions and playback eligibility remain independent of that note. GPT-6.2 Sol implemented and verified the TypeScript workflow with disposable artwork fixtures. [Whole-story review guide](../admin/README.md#review-a-whole-story)

## 2026-11-30 · Curator decisions, intent and history

**Use on frame** makes a generated image eligible when a published library reaches the frame and the schedule selects it. **Leave out** excludes the image. A saved review displays its decision and note together and requires **Edit decision** to reopen the form.

The generation receipts supply the intended scene and any deliberate Easter egg. History uses the recorded image when identifiable. Events from the example week label an illustrative counterpart or original reference explicitly. Each day filter has its own URL. The studio serves the same HTML to direct links and in-place navigation, with browser history and private drafts scoped to the tab.

GPT-6.2 Sol at medium effort handled individual decisions, intent and history previews. GPT-6.2 Sol at high effort handled story feedback and its independent write path.

## 2026-11-30 · Local-only frame browsing

Keep manual browsing on the Pi. Back needs the ordered history of scheduled pictures and a local browsing position. Current clears that position. The playback implementation already updates that position without appending a history entry for a press. The simulator writes actions to its synthetic trace to demonstrate button behavior.

Confirmed by the creator on 30 November. For the hosted pilot, keep press timestamps, counts, browsed picture IDs and the browsing position off the server. Device health can be checked using the active library revision and last successful sync. Verify that a disconnected Back, Back, Current sequence works and reconnecting sends no browsing activity.

## 2026-11-30 · Editable schedules and library preparation

A date-specific schedule takes precedence over its default. An empty day intentionally holds the frame. Saving updates the studio’s private configuration. Preparing a revision creates the private library the device can sync. The schedule editor and private library publisher use the same eligible artwork IDs. Preparation rechecks the source bytes and review state. A date override stores the full day so later changes to a default do not silently change an edited date.

GPT-6.2 Sol at medium effort implemented calendar classification and transactional storage. GPT-6.2 Sol at high effort implemented the editor and offline playback compatibility in parallel. The coordinator integrated private library preparation, browser navigation and end-to-end verification.

The studio recovery tool uses Node’s SQLite backup API for curator state and verifies the catalogue and prepared asset hashes before restoring into a fresh directory. GPT-6.2 Sol at high effort implemented and tested recovery. The coordinator rehearsed it locally against the reviewed library. [Recovery guide](../admin/recovery.md)

## 2026-11-30 · Choosing a slot time

Use hour and minute menus with one-minute precision in each schedule editor. Suggest one hour after the latest time currently in the draft, wrapping at midnight and advancing to an unused minute if needed. An empty day starts at 08:00. GPT-6.2 Sol at medium effort implemented the controls and suggestion logic.

## 2026-11-30 · Frame delivery over HTTPS

One device credential reads one explicitly assigned revision. The operator verifies and assigns a prepared library as a separate action so testing a new studio schedule cannot change what the frame downloads. A pull checks TLS, reads the current assignment, reuses verified local files when available and activates the complete revision transactionally. Device browsing remains local.

GPT-6.2 Sol at high effort implemented the HTTPS service and device pull in parallel. The coordinator integrated assignment, recovery and end-to-end verification. [Delivery guide](../snapshot/delivery.md)

## 2026-11-30 · Batch generation, visual identity and weather

Store actual source-pixel crops with a painting revision and checksum. Eligibility for a proposed cameo depends on visual identification. The curator decides whether the rendered result works in the destination painting. Keep the images and review notes private. Use an immutable job per scene, with independent scope for a frame retry or a whole-story revision. Returned pictures enter pending review. [Generation and review](generation-pipeline.md)

Select scenes using ten years of routine Prague/Ruzyně observations, with common light and weather first and rare weather as explicit exceptions. Preserve the exact condition on published art. GPT-6.1 Terra High inspected the sources and made the seven portrait crops. GPT-6.2 Sol High handled the generation planner and, in a separate assignment, the weather analysis and coverage batch. The coordinator integrated review, backup and playback. [Climate evidence](prague-weather.md)
