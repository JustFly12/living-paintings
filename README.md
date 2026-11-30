# Living Paintings

[From painting intake to review and regeneration](docs/generation-pipeline.md) · [Private character gallery](http://127.0.0.1:4177/personas)

A private picture frame for a painter. It opens with her originals and can later show approved variations and stories. The Raspberry Pi is intended to keep displaying the collection through a network outage.

## Review the generated pilot artwork

From this checkout run `npm --prefix admin start` and open the [local curator studio](http://127.0.0.1:4177/). The [first review register](docs/generation/review.md) links the nine candidates and their exact generation records. The [Pi preflight](pi/README.md) checks the chosen data volume and runtime before a hardware rehearsal.

## Set the picture schedule

Open the local [Schedule](http://127.0.0.1:4177/schedule) to edit weekday and weekend/holiday defaults or choose pictures and times for a single date. **Prepare frame library** saves a private revision for the Pi. [Studio instructions](admin/README.md#schedule-pictures)

## Rehearse snapshot publication and offline sync

Use a disposable catalogue to exercise the publisher and device without reviewing any real artwork. [Snapshot rehearsal and commands](snapshot/README.md)

## Deliver a library to the frame

Assign a prepared revision, serve its verified files over HTTPS and let the frame pull them with its device credential. [Delivery and local rehearsal](snapshot/delivery.md)

## Run the simulated week

From this checkout, run `python3 -m playback simulate` with Python 3.9 or newer. The [seven-day timeline](examples/seven-day-timeline.csv) shows each display change or hold, the selection reason and chapter position. The [playback guide](docs/playback.md) explains the synthetic inputs, trial schedule and journal.

## Artwork intake

The [four-painting catalogue](pilot-manifest.json) records stable painting IDs, source revisions, cast and file checksums. Follow [pilot intake](docs/pilot-intake.md) to restore the exact originals from Downloads and reproduce the corrected references. LP03 is restricted to original playback and fidelity checks pending a daylight reshoot.

## Persona references

[Create and inspect private persona crops](docs/persona-references.md) from the corrected pilot references for future reviewed cameos.

## Content preparation

Use the [LP04 baseline and LP02 chapter briefs](docs/content-pilot.md) for generation. The [local review CLI](docs/preparation.md) imports returned masters and ties each decision to a painting and source revision.

## Project records

- [Back up and restore the private studio](admin/recovery.md)
- [Verified pilot status and next milestone](docs/status.md)
- [Prague weather observations for painting variations](docs/prague-weather.md)
- [Pilot plan and acceptance cases](2026-11-29-living-paintings.md)
- [Design and workflow decisions](docs/decisions.md)
- [Architecture, host discovery and storage budget](docs/architecture.md)
- [Product vision and canonical generation prompt](../../Documents/ChatGPT/Live%20Art%202/Living_Paintings_Project_Vision.md)
- [Idea ledger](../../Documents/ChatGPT/Live%20Art%202/IDEAS.md)
- [Shared project summary](../knowledge-base/projects/living-paintings.md)

The last three links address the creator’s Mac workspace. Keep actual art under the ignored `private/` directory. Source control holds the implementation, its operating instructions and the evidence needed to repeat its checks.
