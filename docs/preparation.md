# Import and review generated images

Run the CLI from the project root with Python 3.9 or newer. Generate images in the
assisted workflow, save the returned files locally, and import each image
individually. Use the exact painting and revision IDs from `pilot-manifest.json`.
The CLI checks that the original photograph and corrected reference match the
intake manifest before accepting an import. The example paths are placeholders.

```sh
python3 -m preparation import private/inbox/card-table-rain.png \
  --painting LP04 --revision r1 --prompt-version vision-v1 --model MODEL_ID \
  --persona LP04:dealer --persona LP04:blue-sleeves --tag rain --tag evening

python3 -m preparation import private/inbox/mermaid-board-01.png \
  --painting LP02 --revision r1 --prompt-version chapter-v1 --model MODEL_ID \
  --persona LP02:lime --persona LP02:maris --persona LP02:amber \
  --chapter under-the-board --position 1 --tag sunset

python3 -m preparation list --decision pending
python3 -m preparation inspect CANDIDATE_ID
python3 -m preparation review CANDIDATE_ID approve
python3 -m preparation review ANOTHER_CANDIDATE_ID reject --note "Invented fingers on the card fan"
```

Use the returned candidate ID in subsequent commands. Open the
`corrected_path` and `master_path` from `inspect` to compare the images. The
`original_path` points to the source photograph. The CLI stores generated PNG,
JPEG and WebP masters byte for byte and identifies their formats by file
signature. Use an image viewer to check that the image opens and judge
composition and fidelity before approving it.

Use one `--persona` with its manifest ID per visible persona, one `--tag` per applicable context, and
`--egg` when an Easter egg is present. An independent variation omits
`--chapter` and `--position`. Give a chapter both fields, with positions starting
at 1. Use the actual model ID and a prompt version that points to the creator's
record of the prompt used.

To replace a rejected image, generate just that image and import its new bytes
with `--retry-of REJECTED_CANDIDATE_ID`. Copy the rejected candidate's painting,
source revision, and chapter and position, if present. Use the metadata
appropriate to the replacement image. Each replacement starts pending and
preserves the earlier decision and approved siblings. Repeating an import with
the same image and metadata returns the existing candidate and decision.
After a reshoot, import outputs using the new source revision. Older decisions
and references remain associated with their own revisions.

By default, the CLI uses `pilot-manifest.json` and
`private/preparation/review.sqlite3` beside the module. Masters live under
`private/preparation/masters/`, keyed by their SHA-256 hashes. Back up both the
private tree and the corresponding intake manifest. Panel derivatives have no
import path in this CLI and appear as an empty list in inspection. This local
catalogue does not publish assets or run generation.

To use a separate catalogue for testing, put the global options
`--catalog /path/to/pilot-manifest.json --private-dir /path/to/private` before the
subcommand. Manifest asset paths resolve relative to the manifest and must land
inside the selected private directory.

Run the CLI regression tests with `python3 -m unittest discover -s tests -v`.
They create synthetic 1×1 PNGs and a temporary private directory.

### Import an image returned for a scene brief

Run from the project checkout. Supply the provider and its reported model version, or record that the version is unknown. Inspect the returned picture before naming visible characters. Repeat `--visible` for each one. Add `--egg` when the intended hidden detail is visible. The studio uses the brief's title, intent and scene context. A returned image enters the normal pending review queue.

```sh
node generation/import-scene.mts --brief private/generation/PLAN/SCENE.json \
  --image /absolute/path/to/returned.png --model 'provider, version unknown'
```

The import pins the brief checksum and source revision. A visible visiting character requires its matching private portrait. Story notes, prior rejected frames and approved continuity images stay in the private job.
