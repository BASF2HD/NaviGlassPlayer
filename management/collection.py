"""Consistent Navidrome database export and validated restore."""
import argparse
import hashlib
import io
import json
import os
from pathlib import Path
import sqlite3
import sys
import tarfile
import tempfile
from contextlib import closing
from datetime import datetime, timezone

TABLES = ("user", "annotation", "playlist", "playlist_tracks", "library", "media_file", "album", "radio")
MAX_DATABASE = 2 * 1024 ** 3
os.umask(0o077)


def describe(db):
    with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True)) as connection:
        if connection.execute("PRAGMA quick_check").fetchall() != [("ok",)]:
            raise ValueError("Database failed SQLite quick_check")
        counts = {name: connection.execute(f'SELECT count(*) FROM "{name}"').fetchone()[0] for name in TABLES}
        counts["favourites"] = dict(connection.execute("SELECT item_type,count(*) FROM annotation WHERE starred=1 GROUP BY item_type"))
        counts["missing"] = connection.execute("SELECT count(*) FROM media_file WHERE missing=1").fetchone()[0]
        libraries = [{"id": i, "name": name, "path": path} for i, name, path in connection.execute("SELECT id,name,path FROM library ORDER BY id")]
        has_properties = connection.execute("SELECT 1 FROM sqlite_master WHERE type='table' AND name='property'").fetchone()
        key_required = bool(has_properties and connection.execute("SELECT 1 FROM property WHERE id='PasswordsEncryptedKey'").fetchone())
        return {"counts": counts, "libraries": libraries, "encryptionKeyRequired": key_required}


def digest(path):
    with path.open("rb") as file:
        sha256 = hashlib.sha256()
        while chunk := file.read(1024 * 1024):
            sha256.update(chunk)
        return sha256.hexdigest()


def backup(db, config, output):
    output.parent.mkdir(parents=True, exist_ok=True, mode=0o700)
    with tempfile.TemporaryDirectory(dir=output.parent) as directory:
        temporary = Path(directory)
        copy = temporary / "navidrome.db"
        with closing(sqlite3.connect(db.resolve().as_uri() + "?mode=ro", uri=True, timeout=30)) as source:
            with closing(sqlite3.connect(copy)) as target:
                source.backup(target, pages=256, sleep=0.05)
                target.execute("PRAGMA journal_mode=DELETE")
        manifest = describe(copy)
        manifest.update({"format": 1, "created": datetime.now(timezone.utc).isoformat(), "sha256": digest(copy)})
        encoded = json.dumps(manifest, indent=2).encode()
        pending = temporary / "collection.ngbackup"
        with tarfile.open(pending, "w:gz") as archive:
            archive.add(copy, arcname="navidrome.db", recursive=False)
            if config and config.is_file():
                archive.add(config, arcname="navidrome.toml", recursive=False)
            info = tarfile.TarInfo("manifest.json")
            info.size = len(encoded)
            archive.addfile(info, io.BytesIO(encoded))
        os.replace(pending, output)
        return manifest


def unpack(archive_path, destination):
    if archive_path.suffix == ".db":
        # Allow migrating an existing Navidrome backup or online SQLite snapshot.
        if archive_path.stat().st_size > MAX_DATABASE:
            raise ValueError("Database is too large")
        with closing(sqlite3.connect(archive_path.resolve().as_uri() + "?mode=ro", uri=True)) as source:
            with closing(sqlite3.connect(destination)) as target:
                source.backup(target)
                target.execute("PRAGMA journal_mode=DELETE")
        return describe(destination)
    with tarfile.open(archive_path, "r:gz") as archive:
        members = archive.getmembers()
        names = [member.name for member in members]
        if len(set(names)) != len(names) or set(names) - {"manifest.json", "navidrome.db", "navidrome.toml"}:
            raise ValueError("Unknown or duplicate backup archive members")
        if not {"manifest.json", "navidrome.db"} <= set(names):
            raise ValueError("Backup is incomplete")
        for member in members:
            limit = MAX_DATABASE if member.name == "navidrome.db" else 1024 * 1024
            if not member.isfile() or member.size > limit:
                raise ValueError("Invalid backup archive member")
        manifest = json.load(archive.extractfile("manifest.json"))
        if manifest.get("format") != 1:
            raise ValueError("Unsupported backup format")
        with archive.extractfile("navidrome.db") as source, destination.open("xb") as target:
            while chunk := source.read(1024 * 1024):
                target.write(chunk)
    if digest(destination) != manifest["sha256"]:
        raise ValueError("Database checksum does not match the backup")
    actual = describe(destination)
    if actual["counts"] != manifest["counts"]:
        raise ValueError("Database counts do not match the backup manifest")
    return actual


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("operation", choices=("backup", "inspect", "prepare"))
    parser.add_argument("--database", type=Path, required=True)
    parser.add_argument("--config", type=Path)
    parser.add_argument("--output", type=Path, required=True)
    parser.add_argument("--mapping", default="{}")
    parser.add_argument("--verify-music", action="store_true")
    args = parser.parse_args()
    if args.operation == "backup":
        result = backup(args.database, args.config, args.output)
    elif args.operation == "inspect":
        with tempfile.TemporaryDirectory() as directory:
            result = unpack(args.database, Path(directory) / "navidrome.db")
    else:
        result = unpack(args.database, args.output)
        mapping = json.loads(args.mapping)
        if mapping:
            with closing(sqlite3.connect(args.output)) as connection:
                for library in result["libraries"]:
                    new_path = mapping.get(str(library["id"]))
                    if new_path and new_path != library["path"]:
                        connection.execute("UPDATE library SET path=? WHERE id=?", (new_path, library["id"]))
                if args.verify_music:
                    if result["encryptionKeyRequired"]:
                        key = json.loads(sys.stdin.read() or '""')
                        existing_key = connection.execute("SELECT value FROM property WHERE id='PasswordsEncryptedKey'").fetchone()[0]
                        if not key or hashlib.sha256(hashlib.sha256(key.encode()).digest()).hexdigest() != existing_key:
                            raise ValueError("The original password encryption key is required to preserve account login")
                    unavailable = 0
                    for path, library_id in connection.execute("SELECT path,library_id FROM media_file WHERE missing=0"):
                        root = Path(mapping[str(library_id)])
                        if not (root / path).is_file():
                            unavailable += 1
                    if unavailable:
                        raise ValueError(f"{unavailable} music files are unavailable in the selected folders")
                connection.commit()
            result = describe(args.output)
    print(json.dumps(result))


if __name__ == "__main__":
    try:
        main()
    except ValueError as error:
        print("VALIDATION: " + str(error), file=sys.stderr)
        sys.exit(2)
