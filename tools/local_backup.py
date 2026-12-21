"""Create a verified local snapshot of MentorOS, including live SQLite data."""
import argparse
from contextlib import closing
from datetime import datetime, timezone
import os
from pathlib import Path
import re
import sqlite3
import stat
import tempfile
import time
import zipfile


REBUILDABLE = {".venv", "node_modules", "__pycache__", ".pytest_cache", ".ruff_cache", ".vite"}
SNAPSHOT = re.compile(r"MentorOS-\d{8}T\d{12}Z\.zip")
SQLITE_HEADER = b"SQLite format 3\x00"


def is_link(path):
    info = path.lstat()
    return bool(info.st_file_attributes & stat.FILE_ATTRIBUTE_REPARSE_POINT)


def is_database(path):
    with path.open("rb") as source:
        return source.read(len(SQLITE_HEADER)) == SQLITE_HEADER


def archived_copy(path, archive, name, scratch):
    original = path.stat()
    if is_database(path):
        deadline = time.monotonic() + 180

        def check_timeout(status, remaining, total):
            if time.monotonic() > deadline:
                raise TimeoutError("SQLite snapshot timed out")

        target = scratch / "snapshot.sqlite"
        try:
            with closing(sqlite3.connect(path.as_uri() + "?mode=ro", uri=True)) as source:
                with closing(sqlite3.connect(target)) as copy:
                    source.backup(copy, pages=256, progress=check_timeout, sleep=0.1)
                    if copy.execute("PRAGMA quick_check").fetchone() != ("ok",):
                        raise RuntimeError("SQLite snapshot failed its integrity check")
            archive.write(target, name)
        finally:
            target.unlink(missing_ok=True)
    else:
        archive.write(path, name)
        current = path.stat()
        if (original.st_size, original.st_mtime_ns) != (current.st_size, current.st_mtime_ns):
            raise RuntimeError("Source file changed during backup")


def raise_walk_error(error):
    raise error


def snapshot(project, backups):
    project = project.resolve(strict=True)
    backups = backups.resolve()
    if backups == project or backups.is_relative_to(project):
        raise ValueError("Backup storage must be outside the project tree")
    backups.mkdir(parents=True, exist_ok=True)
    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ")
    target = backups / f"MentorOS-{stamp}.zip"
    pending = target.with_suffix(".partial")
    count = 0
    links = 0
    try:
        with tempfile.TemporaryDirectory(dir=backups, prefix="snapshot-") as staging:
            with zipfile.ZipFile(pending, "x", zipfile.ZIP_DEFLATED, compresslevel=3) as archive:
                for parent, dirs, files in os.walk(project, onerror=raise_walk_error):
                    directory = Path(parent)
                    for name in dirs[:]:
                        if is_link(directory / name):
                            links += 1
                            dirs.remove(name)
                        elif directory == project / "data" / "documents" and name.startswith(".import-"):
                            # The upload is still being copied and its database row is not committed.
                            dirs.remove(name)
                        elif name in REBUILDABLE and not directory.is_relative_to(project / "data"):
                            dirs.remove(name)
                    for name in files:
                        path = directory / name
                        if is_link(path):
                            links += 1
                            continue
                        relative = path.relative_to(project)
                        if relative.parts[0] == ".git" and name.endswith(".lock"):
                            raise RuntimeError("Git transaction is active")
                        root_name, sep, sidecar = name.rpartition("-")
                        if sep and sidecar in {"wal", "shm", "journal"}:
                            primary = directory / root_name
                            if primary.is_file() and not is_link(primary) and is_database(primary):
                                continue
                        archived_copy(path, archive, relative.as_posix(), Path(staging))
                        count += 1
            with zipfile.ZipFile(pending) as archive:
                if not count or archive.testzip() is not None:
                    raise RuntimeError("Archive integrity check failed")
        os.replace(pending, target)
    finally:
        pending.unlink(missing_ok=True)
    versions = sorted(
        path for path in backups.iterdir()
        if SNAPSHOT.fullmatch(path.name) and not is_link(path) and path.is_file()
    )
    for expired in versions[:-48]:
        expired.unlink()
    print(f"{target.name} | {count} files verified | {links} links skipped")
    return target


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("project", type=Path)
    parser.add_argument("backups", type=Path)
    args = parser.parse_args()
    for attempt in range(3):
        try:
            snapshot(args.project, args.backups)
        except (OSError, RuntimeError, sqlite3.Error) as error:
            if attempt == 2:
                raise SystemExit(f"MentorOS snapshot failed ({type(error).__name__})") from None
            time.sleep(5)
        else:
            break
