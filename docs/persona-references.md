# Private persona references

Reviewed 2026-11-30 against the corrected r1 pilot paintings. Seven rectangular crops preserve the source pixels and surrounding painted context. They are visual references, not isolated characters or proof that a figure should appear in another painting. Maris's crop includes the board, water, and fragments of Amber and the starfish; these are scene context. Fern is provisional; Vale's source has glare and remains restricted to originals and fidelity checks. The two card players are incomplete. The recipe marks Maris, Lime and Amber as possible cameos; all other entries are source-only. A curator must decide whether each proposed cameo suits its destination painting.

Use Node 22.18 or newer, macOS `sips` and Python with Pillow (the existing intake dependency). From the project root:

```sh
PERSONA_PYTHON=/Users/evgeniy-mac-home/.cache/codex-runtimes/codex-primary-runtime/dependencies/python/bin/python3 \
  node scripts/persona-references.ts --source-root "$PWD" --output-root "$PWD"
```

Set `PERSONA_PYTHON` to another Python interpreter with Pillow, or omit it when `python3` has Pillow. The command checks the manifest and corrected source SHA-256 before cropping, writes private PNGs and `private/persona-references/index.json`, and leaves originals and corrected references untouched. Run it again after restoring the same source bytes; compare output hashes if Pillow or its PNG codec changes. The recipe records normalized left, top, right and bottom boundaries, source revision and SHA-256; pixel boundaries round outward. The local index maps each painting-local persona ID to its root-relative crop path and hash, source path and hash, revision, crop and reuse note. PNGs and the index remain in ignored private storage and must be backed up privately. A new source revision needs a newly reviewed recipe; never silently substitute a source.

`loadPersonaReferences(root)` checks index schema, paths, source revision and both file hashes before returning the index. It throws for absent or invalid files. Run the synthetic tests with `PERSONA_PYTHON=<python-with-Pillow> node --test scripts/tests/persona-references.test.ts`.
