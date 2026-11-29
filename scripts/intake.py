#!/usr/bin/env python3
"""Create reproducible corrected references from privately retained originals."""
import argparse
import hashlib
import json
import math
import os
import shutil
import subprocess
import tempfile
from pathlib import Path

import numpy as np
from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parents[1]
MANIFEST = ROOT / 'pilot-manifest.json'


def digest(path):
    result = hashlib.sha256()
    with path.open('rb') as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b''):
            result.update(block)
    return result.hexdigest()


def private_path(root, name):
    base = (root / 'private').resolve()
    path = (root / name).resolve()
    if not path.is_relative_to(base) or path == base:
        raise ValueError(f'Asset path must be inside private/: {name}')
    return path


def reference(source, output, corners, expected_hash):
    output.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    os.chmod(output.parent, 0o700)
    # Use a private same-filesystem staging directory for atomic replacement.
    with tempfile.TemporaryDirectory(dir=output.parent, prefix='.intake-') as tmp:
        staging = Path(tmp)
        decoded = staging / 'decoded.png'
        candidate = staging / 'reference.png'
        if source.suffix.lower() == '.heic':
            subprocess.run(['heif-convert', str(source), str(decoded)], check=True,
                           stdout=subprocess.DEVNULL)
        else:
            shutil.copyfile(source, decoded)
        with Image.open(decoded) as raw:
            im = ImageOps.exif_transpose(raw).convert('RGB')
        if corners:
            pts = [(x * im.width, y * im.height) for x, y in corners]
            def distance(a, b):
                return math.hypot(a[0] - b[0], a[1] - b[1])
            width = round((distance(pts[0], pts[1]) + distance(pts[3], pts[2])) / 2)
            height = round((distance(pts[0], pts[3]) + distance(pts[1], pts[2])) / 2)
            targets = [(0, 0), (width - 1, 0), (width - 1, height - 1), (0, height - 1)]
            matrix, values = [], []
            for (x, y), (u, v) in zip(targets, pts):
                matrix.extend([[x, y, 1, 0, 0, 0, -u*x, -u*y],
                               [0, 0, 0, x, y, 1, -v*x, -v*y]])
                values.extend([u, v])
            coeff = np.linalg.solve(matrix, values)
            im = im.transform((width, height), Image.Transform.PERSPECTIVE,
                              coeff, Image.Resampling.BICUBIC)
        im.save(candidate, format='PNG', compress_level=6)
        os.chmod(candidate, 0o600)
        actual = digest(candidate)
        if expected_hash and actual != expected_hash:
            raise ValueError(f'Reference hash mismatch: {output}: {actual}')
        os.replace(candidate, output)
        return actual, im.size


def restore_original(source_dir, revision, target):
    """Install a missing original only when its bytes match the recorded source."""
    if target.exists():
        return
    name = revision['source_filename']
    if Path(name).name != name:
        raise ValueError(f'Expected a source filename: {name}')
    target.parent.mkdir(mode=0o700, parents=True, exist_ok=True)
    with tempfile.TemporaryDirectory(dir=target.parent) as temp:
        staged = Path(temp) / 'original'
        shutil.copyfile(source_dir / name, staged)
        staged.chmod(0o600)
        if digest(staged) != revision['original']['sha256']:
            raise ValueError(f'Original hash mismatch: {name}')
        try:
            os.link(staged, target)
        except FileExistsError:
            pass  # A concurrent import won. The caller verifies its bytes.


def main():
    # Restrict newly created intermediate directories and decoder output.
    os.umask(0o077)
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--source-dir', type=Path, help='restore missing original bytes by filename')
    args = parser.parse_args()
    manifest = json.loads(MANIFEST.read_text())
    for work in manifest['paintings']:
        for rev in work['revisions']:
            source = private_path(ROOT, rev['original']['path'])
            output = private_path(ROOT, rev['reference']['path'])
            if not source.is_relative_to(ROOT / 'private/originals'):
                raise ValueError(f'Original outside private/originals: {source}')
            if not output.is_relative_to(ROOT / 'private/references'):
                raise ValueError(f'Reference outside private/references: {output}')
            if args.source_dir:
                restore_original(args.source_dir, rev, source)
            if digest(source) != rev['original']['sha256']:
                raise ValueError(f'Original hash mismatch: {source}')
            actual, size = reference(source, output, rev['reference']['corners_normalized'],
                                     rev['reference']['sha256'])
            print(work['id'], rev['id'], 'source verified; reference', actual, size)


if __name__ == '__main__':
    main()
