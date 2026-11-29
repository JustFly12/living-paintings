# Private pilot intake

Verified 2026-11-29. The manifest records four painting IDs, painting-local personas, immutable source revisions and SHA-256 hashes for originals and corrected references. LP03 is restricted to original playback and fidelity checks: reflections and uneven lighting remain despite perspective correction. All four inputs merit daylight review; the corner selections are approximate, not physical measurements. LP04 was already cropped, so its supplied composition is retained. Original bytes are untouched; references are separate files. No shared personas are inferred.

The `private/` tree is ignored and must be transferred and backed up privately; the manifest alone does not contain artwork. Keep the directory private (mode 700, files 600), and never publish it with the code. `source_filename` is informational; the hashes identify exact bytes. PNG references are provisional, not artist-approved masters. Colours reflect the supplied lighting; no colour correction is asserted.

Prerequisites: Python 3 with Pillow and NumPy, plus `heif-convert` on PATH. From the repository root:

```
python3 scripts/intake.py --source-dir "$HOME/Downloads"
python3 scripts/verify_intake.py
python3 -m unittest discover -s tests
```

On a fresh checkout, this command restores missing originals by exact filename after checking their recorded SHA-256. Existing originals are retained and verified. The intake checks each original hash before generating a reference. It decodes HEIC, applies available orientation, then maps manually selected normalized corners onto a rectangle; LP04 retains its existing full frame. References are checked against recorded hashes. Codec or library versions may produce different bytes; inspect differences before recording a new hash, never silently replace provenance. The script overwrites references only, never originals.

For a daylight replacement, privately preserve its original bytes under a new revision path; append a revision with its exact filename, hash, new reference path, corner coordinates and quality notes. Generate and inspect the new reference, record its hash, then switch `active_revision` after review. Keep old revisions and painting-local personas; do not reuse a revision ID. `variations_allowed` remains false for LP03 until a curator decides that a reshoot is satisfactory.

On this Mac the verified interpreter is `/Users/evgeniy-mac-home/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3` (Python 3.12.14, Pillow 13.0.0, NumPy 2.3.5); `heif-convert` 1.23.2 was on PATH. Use that interpreter in place of `python3` above if the system Python lacks these packages. The regeneration stages privately and replaces the prior reference atomically only after its expected hash matches.
