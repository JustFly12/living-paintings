#!/usr/bin/env python3
"""Validate catalogue relationships, private asset hashes, and readable references."""
import json
from PIL import Image
from intake import ROOT, digest, private_path


def require(condition, message):
    if not condition:
        raise ValueError(message)


def verify(data, root=ROOT):
    seen = set()
    for work in data['paintings']:
        require(work['id'] not in seen, 'Duplicate painting ID')
        seen.add(work['id'])
        revisions = {revision['id'] for revision in work['revisions']}
        require(len(revisions) == len(work['revisions']), 'Duplicate revision ID')
        require(work['active_revision'] in revisions, 'Missing active revision')
        personas = work['personas']
        require(len({p['id'] for p in personas}) == len(personas), 'Duplicate persona ID')
        require(all(p['id'].startswith(work['id'] + ':') for p in personas),
                'Persona belongs to another painting')
        for revision in work['revisions']:
            for kind in ('original', 'reference'):
                asset = revision[kind]
                path = private_path(root, asset['path'])
                require(digest(path) == asset['sha256'], f'Hash mismatch: {path}')
            with Image.open(private_path(root, revision['reference']['path'])) as image:
                image.verify()
    require(len(seen) == 4, 'Expected four paintings')
    return len(seen)


if __name__ == '__main__':
    data = json.loads((ROOT / 'pilot-manifest.json').read_text())
    print(f'Verified {verify(data)} paintings, all revisions and private asset hashes')
