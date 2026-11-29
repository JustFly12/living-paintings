# Living Paintings implementation plan

**Handoff · 29 November 2026.** Build a private picture frame for a painter. It opens with her originals, then shows other moments in the same painted worlds. The first release is a four-painting pilot. A week of scheduled playback, including overnight holds, should work before expanding the library to 100–200 images.

**For the implementing agent.** Start infrastructure discovery (0) and pilot intake (1) together. Use the checklist to record progress and the acceptance cases to demonstrate it. If working in Codex with Superpowers, use the executing-plans workflow. The [product vision](../../Documents/ChatGPT/Live%20Art%202/Living_Paintings_Project_Vision.md) contains the artistic requirements and the complete five-variation prompt in §12. The [idea ledger](../../Documents/ChatGPT/Live%20Art%202/IDEAS.md) records pickup separately from implementation. Earlier conversation history is incomplete. Where this plan supplies a default, label it as a pilot choice in the admin or project notes.

**Architecture.** A private hosted admin manages artworks and schedules. The Raspberry Pi periodically syncs an approved library and selects images locally. OpenAI-assisted analysis, scenario writing and image generation happen during content preparation. The frame renders prepared stills. Target display: Pimoroni Inky Impression 13.3″ Spectra 6, PIM774, 1600 × 1200. The existing admin stack, Pi model, hosting provider and weather provider still need identification or selection. [Display specifications](https://shop.pimoroni.com/products/inky-impression)

## 0. Decide and document the technical architecture

**Recommended pilot deployment.** Start with the existing Hetzner machine for the private admin, library and publication service. One host keeps the curator’s changes and the resulting snapshots together. Check the existing admin before adopting the proposed storage and runtime choices below.

| Runs on | Responsibility and proposed implementation |
| --- | --- |
| Curator’s browser | Sign in over HTTPS. Upload, review, schedule and publish. The server enforces access to images and admin actions. |
| Creator’s Mac and OpenAI | Start with the existing assisted generation workflow. Keep painting and source revision IDs with each generated result and import the selected images into the private admin. A later automated worker can use the same import contract. |
| Hetzner | Run the admin and its backend in a dedicated Compose project. Reuse the admin’s existing database if suitable. For a single-curator pilot with no existing database, use SQLite on a persistent volume and private files for originals, derivatives and immutable published snapshots. Measure asset sizes and backup headroom before scaling. |
| Raspberry Pi | A local service maintains the active library, a SQLite playback journal, scheduler, panel driver and wired button inputs. The Pi initiates authenticated outbound HTTPS requests for the latest manifest and missing assets. It verifies them before switching revisions. The device credential is scoped to its own approved content. |
| Weather source | Proposed route: Hetzner fetches a forecast for the configured location and serves the Pi a timestamped cache independently of content publication. The Pi uses fresh cached data or applies its offline fallback. The provider and freshness interval are implementation decisions. |

**Data flow.** A curator publishes a revision. The backend exposes its manifest and assets. The Pi pulls the revision when connected, then handles each display change locally. For diagnosis the Pi can return the active revision and last successful sync. A server or internet outage leaves the published schedule, pictures, history navigation and chapter cursor available on the device.

**Access checked 29 November 2026.** A read-only SSH connection from the creator’s Mac succeeded using the existing identity and known-host record. The host reported Docker Compose 2.40.3 and 28 GiB available on the root filesystem. Access instructions are in the [private Hetzner runbook](/Users/evgeniy-mac-home/evg-repoz/knowledge-base/infrastructure/hetzner.md). The implementing agent should use the existing key in place and recheck connectivity in its own session. SSH network permission can depend on the agent’s sandbox.

- [ ] Inspect the admin checkout and the live host. Record the runtime, existing data store, free disk and memory, other services, ingress/TLS arrangements and available backup destination. Verify which domain or private access route the curator and Pi can reach. Keep this project’s service, volumes and deployment lifecycle independent of other applications on the host.
- [x] Decide whether Vercel adds value after inspecting the UI. If the existing app already uses Vercel or a Vercel frontend simplifies delivery, document the split: Vercel serves the frontend, Hetzner owns the API, private assets and snapshots. Specify the browser authentication flow and allowed origin. Ask the creator only for a concrete account action such as connecting the repository, authorising the project or adding a DNS record. The Hetzner-only route requires no Vercel setup.
- [x] Give the creator a short architecture record at `docs/architecture.md` in the implementation checkout before deploying. Include a component and data-flow diagram, actual stack, hosting decision and rationale, data and credential ownership, storage estimate for 200 images, backup destination, restore procedure and any account action still needed. Mark measured facts and proposed values separately.
- [ ] Verify the deployed design in task 4. An authorised curator can publish, an unauthenticated request cannot retrieve a private asset, the Pi can fetch its revision, and the frame advances offline. Restore a snapshot and catalogue into a disposable location and confirm that their asset references resolve. Record service paths and verified deploy, rollback and recovery commands in the project runbook.

## 1. Establish the pilot and its inputs

- [ ] Locate the admin UI the creator says already exists. Record its checkout, startup command, current features and the quickest way to run a private pilot. At handoff, the selected workspace contains the vision and ledger. The separate folder `/Users/evgeniy-mac-home/evg-repoz/live-art` was empty on inspection. If the admin source is still unavailable, proceed with a local manifest and playback simulator while locating it.
- [x] Import the four supplied files from `/Users/evgeniy-mac-home/Downloads/` into private pilot storage. Preserve the original bytes. Decode the HEIC files, apply orientation, select the four artwork corners where necessary and save a separate corrected reference. Inspect the pixels after conversion. On this Mac, `heif-convert` decoded all three HEIC files successfully.
- [x] Assign a stable painting ID and a replaceable source revision. The suggested IDs and working names below are internal. Another agent on a different machine will need the four source files transferred privately.

| Painting ID and working name | Exact source filename | Observed scene and pilot use |
| --- | --- | --- |
| LP01 · Forest Clearing | `IMG_5689.HEIC` | Many individually brushed green trees, a brown disc in an orange sky and a tiny reclining-looking figure on a yellow shape. Internal name **Fern** for the possible figure. Keep its identity provisional and its marks tiny. Exclude the room around the canvas. |
| LP02 · Mermaid at Sunset | `IMG_5679 2.heic` | A golden-haired mermaid holds a pink board-like form near two striped fish. A red starfish and broad petal-like sunset shapes anchor the scene. Use **Maris** for the mermaid, **Lime** and **Amber** for the fish. Strong candidate for a chapter. |
| LP03 · Outstretched Figure | `IMG_5677.HEIC` | A dark-haired figure extends both arms across a pale ground. Use **Vale**. The oblique photograph includes a frame, mat and reflections. Use the painting only for fidelity checks or original playback until the corrected reference is satisfactory. |
| LP04 · Card Table | `IMG_5680 2.PNG` | Cropped players, a fan of painted cards, green oval shapes and contrasting stripes. Use **Dealer** and **Blue Sleeves** as scene-local labels. Preserve the cropped composition, abbreviated hands and hand-painted card marks. Best first test of the existing prompt. |

**Pilot check.** Four source records open visibly, each corrected reference points back to its original, and the same artwork can receive a daylight photograph as revision 2 without losing its persona links. Only infer a recurring persona across paintings when the visual evidence supports it.

## 2. Build the content workflow

Verified on 29 November 2026. Five LP04 variations, three sequential LP02 chapter frames and one independent bedtime image are available for curator review. [Open the review register](docs/generation/review.md). The curatorial acceptance cases below remain open until reviewed.

- [ ] For each work, record its visible entities, internal names, description, optional artist note, details to preserve and whether variations are allowed. Allow originals-only abstract works. Analyse photos independently, then reconcile names across the collection before writing shared scenarios.
- [ ] Run the existing §12 prompt on LP04 as the baseline: one source, five separate mixed variations. Compare each with the corrected original. Reject invented fingers, newly legible card lettering, altered framing or a generic finish. Preserve ambiguous brushwork. Keep originals independently eligible for display.
- [ ] Write a short scenario for LP02 and generate its moments in sequence. Example for testing: Lime approaches the board, disappears under it, then reappears beside Amber. Reference the original for each image and use the shared character descriptions for continuity. Review this as a chapter. Also prepare one eligible sleeping scene for the evening test.
- [x] Track painting ID, source revision, personas actually visible, prompt version, model, scenario/sequence position, context tags, Easter egg flag and review outcome per output. Separate master images from panel derivatives. Provide an import/review path that can retry a rejected image without rerunning approved siblings.

**Pilot check.** The curator can trace a displayed image to its source, compare independent variations with a chapter, and regenerate selected outputs after a reshoot. Select the OpenAI models and batch size using pilot fidelity, continuity, review effort and cost. Parallelise independent paintings only after their shared names are settled.

Verified on 30 November 2026 with synthetic imports. The chapter review shows numeric moment order across decision filters, groups retries and alternates, links each thumbnail to individual review and keeps standalone bedtime in the independent queue. Story feedback can be saved and revised without changing candidate decisions. The local admin rejects stale feedback edits. [Review guide](admin/README.md#review-a-whole-story)

## 3. Implement local selection and simulate a week

Build and test the selector independently of the screen and network. A useful interface is `choose_next(slot, context, library, playback_state)`, returning a display image or a hold decision plus a human-readable reason. Inject the clock, forecast and random source for repeatable tests.

| Situation | Required behaviour or proposed pilot default |
| --- | --- |
| Opening reveal | Pin selected originals in a defined order. About one day is a trial duration. Only originals are eligible until the reveal ends. |
| Normal automatic slot | Filter the locally available, approved images by the slot and applicable context. Select using persona preferences, Easter egg target and recent history. Record why the image was chosen. |
| Quiet or away period | Hold the current image and story position. Use the final permitted evening change for an eligible sleeping version. The first permitted morning slot resumes playback. Suggested fallback: hold the current image when its painting has no suitable sleeping version. |
| Story slot | A chapter contains multiple connected stills. Persist the next position, show each moment in sequence during permitted hours and allow passive viewing. Try a designated story day and, separately, a story when a multi-day forecast stays similar. Frequency and trigger are open. |
| Stale weather or no match | Pilot default: ignore stale weather, use a suitable context-neutral image if available, otherwise hold. Keep time-of-day rules tied to the configured local timezone. |
| History browsing | Back goes one shown image older. Current returns to the current scheduled image. At the oldest entry, Back holds. Browsing cannot expose future images or move the chapter cursor. Proposed automatic return: the next permitted scheduled change. |

- [x] Persist the active schedule version, last completed slot, last scheduled image, display history and chapter position. Keep the browsing cursor separate. Make repeated ticks for one slot harmless. After an outage, resume at the next valid opportunity without fast-forwarding through missed story images.
- [x] Implement the optional frequency controls in automatic slots. A trial 20% Easter egg target means about one in five eligible automatic choices over time when suitable material exists. The prompt’s 25% guideline applies to generated content. Use relative persona preferences such as Less often, Normal and More often. Preserve fixed slots and an active chapter when preferences change or new work arrives.
- [x] Exercise the selector with a fake clock. Simulate two reveal originals, the transition to automatic playback, a chapter spanning an away period, a sleeping scene, a morning with stale weather and a newly synced painting. Replay a due slot after restart and check it produces one history entry. With both egg and ordinary content available, run a long seeded sequence to verify that changing the target changes observed frequency. Include a case where several personas share one image.

**Pilot check.** Export a seven-day timeline showing each change or hold, its reason and its effect on story position. Three daily images and two days with one painting are adjustable trial settings. A fixed painting cadence can wait until someone has lived with the frame.

## 4. Deliver private administration and offline sync

**30 November 2026.** The local publisher and Pi sync command can be rehearsed independently of generated-art reviews. A synthetic end-to-end case exercises a broken revision, offline scheduling, retry, history navigation and rollback. Authenticated HTTPS delivery passed a local rehearsal using the service and device commands, including an interrupted download and a retry. Hosting the service and running the physical-device rehearsal remain open. [Delivery guide](snapshot/delivery.md) [Snapshot guide](snapshot/README.md)

- [ ] Extend the existing admin where possible. Support importing originals and variations, editing tags and persona links, reviewing images, and arranging the reveal. Provide a visual timeline distinguishing pinned images, automatic slots, stories, bedtime and quiet/away windows. Show a conditional preview for forecast-based choices. Drag-and-drop is a preference to evaluate.
- [x] **Edit the daily picture schedule** (requested 30 November 2026). Provide two editable defaults in Europe/Prague local time: weekdays, and weekends or Czech public holidays. A public holiday on a weekday uses the weekend/holiday default. Show which default supplies the selected day. Offer **Edit default** and **Change only this day**. Both allow changing a slot’s time and picture, with an artwork preview. A date-specific override takes precedence and can be removed to restore the default.
  - Verify an ordinary weekday, a weekend and a Czech public holiday falling on a weekday. Changing a default updates matching dates that inherit it. Changing today’s time and picture applies only to that date. Published changes govern upcoming slots and preserve recorded playback history.
  - Show each scheduled time once in the editor. The pilot keeps physical Back and Current presses private to the Pi. The hosted schedule editor shows planned slots. Synthetic replay and browsing events can appear in a clearly labeled rehearsal trace. The [sample week](examples/seven-day-timeline.csv) records one scheduled display at 13:00 on 30 November plus four replay or browsing events at that minute. Use this case to verify the distinction.
- [x] Publish a versioned snapshot with approved assets, image metadata, settings and schedule in one revision. On the Pi, stage downloads, validate asset hashes and references, then switch the active revision atomically. Retain the previous working snapshot for recovery. Keep device playback history separate from the published schedule.
- [ ] Restrict artwork and admin access to authorised users/devices. Keep provider credentials outside the snapshot. Document where originals, history and backups live, plus the restore and deletion steps. Use the established host and access pattern after inspecting the admin. Hetzner and Vercel are candidate hosts.

**Pilot check.** Pin LP04 for the reveal, leave the next afternoon automatic, change a persona weight and publish. Confirm the Pi sees the whole revision. Interrupt the next sync midway and disconnect the network: playback continues from the previous complete revision. Reconnect and retry. A newly approved image can enter a future automatic choice while historical entries retain the images actually shown.

## 5. Integrate the panel and two wired controls

- [ ] Fit each corrected artwork inside the panel canvas while preserving aspect ratio and the complete painted composition. Test orientation and neutral margins with the tall mermaid and wide figure. Compare panel rendering with the master, especially the sunset gradients, tiny trees and striped cards.
- [ ] Prototype separate **Back** and **Current** switches wired to the Pi. Verify available connections against the PIM774 and selected Pi before assigning pins. Try placement and cable routing in the intended enclosure. Debounce inputs, serialise refreshes and test rapid presses while a refresh is in progress.
- [ ] After a completed refresh, persist the resulting state. Test power loss during refresh and during state persistence. On recovery, reconcile the physical display with the last valid state, preserving chapter continuity. If the clock is unreliable after power loss, hold the image until scheduling time is trustworthy.

**Pilot check.** Photograph the four originals on the actual panel in daylight and evening light. Verify repeated Back presses stop at the oldest image, Current returns directly, and scheduled playback resumes on its own. Record actual end-to-end refresh time, reachability and any artwork that needs a better daylight reference.

## 6. Rehearse the gift and decide when to scale

- [ ] Run the simulated week first, then rehearse on the physical frame with private access and a real network interruption. Compare admin intent, Pi history and what appeared on screen. Include the reveal ending during quiet hours, the overnight story hold, an unavailable asset and a replacement source photograph.
- [ ] Show the creator the four originals on the panel, five LP04 variations, the LP02 chapter and the rehearsal timeline. Record what the creator approves, the changes needed, and which provisional sources should be reshot before generating the larger collection.
- [ ] Hand over setup, private access, backup/restore, sync rollback and button wiring notes with the verified software revision. Mark ledger items implemented only when their individual behaviour has been demonstrated. Optional personal motifs remain editorial choices; consult the ledger before generating, especially for the sensitive Sheltie remembrance.

**Workstream order.** Catalogue and artistic tests (1–2), scheduler simulation (3) and panel/button prototyping (5) can progress independently once they agree on painting IDs and display outcomes. The admin and Pi sync work (4) consumes that contract. The physical rehearsal (6) joins them. A missing admin checkout or unavailable panel need only hold the steps that depend on it.

**First-version finish line.** The creator can publish a private four-painting collection and schedule, watch the originals give way to approved variations, see a chapter pause overnight, browse only already-shown pictures, and leave the disconnected Pi running through the next local slot. Keep simulator evidence and physical-panel evidence separately identified in the handoff.
