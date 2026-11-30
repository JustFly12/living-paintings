"""Import and review generated Living Paintings masters on the creator's Mac."""

import argparse
from contextlib import closing
from hashlib import sha256
import json
import os
from pathlib import Path
import sqlite3
from tempfile import NamedTemporaryFile


REPO = Path(__file__).resolve().parent
DECISIONS = {"approve": "approved", "reject": "rejected"}


def source_assets(catalog, private, painting_id, revision_id, personas):
    manifest = json.loads(catalog.read_text(encoding="utf-8"))
    for painting in manifest["paintings"]:
        if painting["id"] != painting_id:
            continue
        if painting["variations_allowed"] is not True:
            raise ValueError(f"{painting_id} does not allow variations")
        known = {persona["id"] for persona in painting["personas"]}
        unknown = set(personas) - known
        if unknown:
            raise ValueError(f"Unknown persona for {painting_id}: {', '.join(sorted(unknown))}")
        for revision in painting["revisions"]:
            if revision["id"] != revision_id:
                continue
            source = {}
            for kind, field in (("original", "original"), ("corrected", "reference")):
                asset = revision[field]
                path = (catalog.parent / asset["path"]).resolve()
                if not path.is_relative_to(private):
                    raise ValueError(f"{kind} source must be within {private}")
                if sha256(path.read_bytes()).hexdigest() != asset["sha256"]:
                    raise ValueError(f"{kind} source checksum mismatch: {path}")
                source[f"{kind}_path"] = path.relative_to(private).as_posix()
                source[f"{kind}_sha256"] = asset["sha256"]
            return source
    raise ValueError(f"Unknown source {painting_id}/{revision_id}")


def image_extension(data):
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return ".png"
    if data.startswith(b"\xff\xd8\xff"):
        return ".jpg"
    if data.startswith(b"RIFF") and data[8:12] == b"WEBP":
        return ".webp"
    raise ValueError("Expected a generated PNG, JPEG or WebP master")


def store_master(path, data):
    path.parent.mkdir(mode=0o700, exist_ok=True)
    if path.exists():
        if path.read_bytes() != data:
            raise ValueError(f"Stored master checksum mismatch: {path}")
        return
    with NamedTemporaryFile(dir=path.parent, delete=False) as temp:
        staged = Path(temp.name)
        try:
            temp.write(data)
            temp.close()
            staged.replace(path)
        finally:
            staged.unlink(missing_ok=True)


def record(db, candidate_id):
    row = db.execute(
        "SELECT id, metadata, decision, review_note FROM candidates WHERE id = ?", (candidate_id,)
    ).fetchone()
    if row is None:
        raise ValueError(f"Unknown candidate {candidate_id}")
    return unpack(row)


def unpack(row):
    candidate_id, metadata, decision, review_note = row
    return {"id": candidate_id, **json.loads(metadata), "decision": decision, "review_note": review_note}


def brief_fields(args, private, source):
    if not args.scene_brief:
        if args.cameo:
            raise ValueError("Import cameos with their generation scene brief")
        return {}
    path = args.scene_brief.resolve()
    if not path.is_relative_to(private / "generation"):
        raise ValueError("Expected a private generation scene brief")
    raw = path.read_bytes()
    job = json.loads(raw)
    origin = job["source"]
    if (job["schema_version"] != 1 or origin["painting_id"] != args.painting or origin["revision"] != args.revision
            or origin["reference"]["sha256"] != source["corrected_sha256"]
            or origin["original"]["sha256"] != source["original_sha256"]):
        raise ValueError("Scene brief source does not match the verified painting revision")
    story = job.get("story") or {}
    if (story.get("id"), story.get("position"), job.get("retry_of")) != (args.chapter, args.position, args.retry_of):
        raise ValueError("Scene brief story or retry does not match the return")
    context = job.get("context", {})
    if not isinstance(context, dict) or set(context) - {"season", "daypart", "weather"} or any(v not in args.tag for v in context.values()):
        raise ValueError("Invalid structured scene context")
    if set(job["context_tags"]) != set(args.tag):
        raise ValueError("Scene context does not match the brief")
    planned = {item["id"]: item["role"] for item in job["personas"]}
    if any(planned.get(p) != "native" for p in args.persona):
        raise ValueError("Visible persona is outside the scene cast")
    if args.cameo:
        if not args.egg:
            raise ValueError("Confirm the visible Easter egg with --egg")
        index = json.loads((private / "persona-references" / "index.json").read_text())
        for persona in args.cameo:
            ref = index["references"].get(persona, {})
            if planned.get(persona) != "cameo" or ref.get("reuse") != "cameo" or ref.get("painting_id") == args.painting:
                raise ValueError("Expected a permitted cameo from another painting")
    review = job["review"]
    if not all(isinstance(review.get(k), str) and review[k].strip() for k in ("title", "intent")):
        raise ValueError("Scene brief requires a title and intent")
    result = {"scene_brief_sha256": sha256(raw).hexdigest(), "reviewTitle": review["title"], "reviewIntent": review["intent"]}
    result["scene_context"] = context
    if args.egg and review.get("easterEggDetail"):
        result["easterEggDetail"] = review["easterEggDetail"]
    if args.cameo:
        result["cameos"] = sorted(set(args.cameo))
    return result


def import_candidate(db, private, args):
    if (args.chapter is None) != (args.position is None):
        raise ValueError("Supply both --chapter and --position for a chapter candidate")
    if args.position is not None and args.position < 1:
        raise ValueError("--position must be at least 1")
    data = args.image.read_bytes()
    digest = sha256(data).hexdigest()
    master = Path("preparation", "masters", digest + image_extension(data))
    source = source_assets(args.catalog, private, args.painting, args.revision, args.persona)
    metadata = {
        "painting_id": args.painting,
        "source_revision": args.revision,
        "personas": sorted(set(args.persona + args.cameo)),
        "prompt_version": args.prompt_version,
        "model": args.model,
        "chapter": args.chapter,
        "position": args.position,
        "context_tags": sorted(set(args.tag)),
        "easter_egg": args.egg,
        "retry_of": args.retry_of,
        "asset_kind": "master",
        "master_sha256": digest,
        "master_path": master.as_posix(),
        **source,
        **brief_fields(args, private, source),
    }
    payload = json.dumps(metadata, sort_keys=True)
    candidate_id = sha256(payload.encode("utf-8")).hexdigest()
    db.execute("BEGIN IMMEDIATE")
    existing = db.execute(
        "SELECT id, metadata, decision, review_note FROM candidates WHERE id = ?", (candidate_id,)
    ).fetchone()
    if existing is not None:
        store_master(private / master, data)
        return unpack(existing)
    if args.retry_of:
        prior = record(db, args.retry_of)
        if prior["decision"] != "rejected":
            raise ValueError("Retry requires a rejected candidate")
        for field in ("painting_id", "source_revision", "chapter", "position"):
            if prior[field] != metadata[field]:
                raise ValueError(f"Retry must use the rejected candidate's {field}")
        if prior["master_sha256"] == digest:
            raise ValueError("Retry requires a new image")
    store_master(private / master, data)
    db.execute(
        "INSERT INTO candidates (id, metadata, decision) VALUES (?, ?, 'pending')",
        (candidate_id, payload),
    )
    return record(db, candidate_id)


def run(db, private, args):
    if args.operation == "import":
        return import_candidate(db, private, args)
    if args.operation == "list":
        rows = db.execute(
            """SELECT id, metadata, decision, review_note FROM candidates
               WHERE (? IS NULL OR decision = ?) ORDER BY rowid""",
            (args.decision, args.decision),
        )
        return [unpack(row) for row in rows]
    if args.operation == "review":
        db.execute("UPDATE candidates SET decision = ?, review_note = ? WHERE id = ?",
                   (DECISIONS[args.action], args.note, args.id))
        return record(db, args.id)
    result = record(db, args.id)
    for field in ("original_path", "corrected_path", "master_path"):
        result[field] = str(private / result[field])
    result["panel_derivatives"] = []
    return result


def nonempty(text):
    value = text.strip()
    if not value:
        raise argparse.ArgumentTypeError("value cannot be blank")
    return value


def parse_args():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--private-dir", type=Path, default=REPO / "private")
    parser.add_argument("--catalog", type=Path, default=REPO / "pilot-manifest.json")
    subcommands = parser.add_subparsers(dest="operation", required=True)
    add = subcommands.add_parser("import", help="record an image as a pending master")
    add.add_argument("image", type=Path)
    for flag in ("painting", "revision", "prompt-version", "model"):
        add.add_argument(f"--{flag}", type=nonempty, required=True)
    add.add_argument("--persona", type=nonempty, action="append", default=[])
    add.add_argument("--tag", type=nonempty, action="append", default=[])
    add.add_argument("--egg", action="store_true")
    add.add_argument("--scene-brief", type=Path)
    add.add_argument("--cameo", type=nonempty, action="append", default=[])
    add.add_argument("--chapter", type=nonempty)
    add.add_argument("--position", type=int)
    add.add_argument("--retry-of", type=nonempty)

    listing = subcommands.add_parser("list", help="list candidates and their decisions")
    listing.add_argument("--decision", choices=("pending", *DECISIONS.values()))
    inspect = subcommands.add_parser("inspect", help="show source and master paths for comparison")
    inspect.add_argument("id")
    review = subcommands.add_parser("review", help="record an explicit review decision")
    review.add_argument("id")
    review.add_argument("action", choices=DECISIONS)
    review.add_argument("--note", type=nonempty, help="artistic feedback or reason for retry")
    return parser, parser.parse_args()


def main():
    os.umask(0o077)
    parser, args = parse_args()
    private = args.private_dir.resolve()
    directory = private / "preparation"
    try:
        private.mkdir(mode=0o700, exist_ok=True)
        directory.mkdir(mode=0o700, exist_ok=True)
        with closing(sqlite3.connect(directory / "review.sqlite3")) as db, db:
            db.execute(
                """CREATE TABLE IF NOT EXISTS candidates (
                       id TEXT PRIMARY KEY,
                       metadata TEXT NOT NULL,
                       review_note TEXT,
                       decision TEXT NOT NULL CHECK (decision IN ('pending', 'approved', 'rejected'))
                   )"""
            )
            result = run(db, private, args)
    except (OSError, ValueError, KeyError, sqlite3.Error) as error:
        parser.error(str(error))
    print(json.dumps(result, indent=2, ensure_ascii=False))


if __name__ == "__main__":
    main()
