import sys
from zipfile import ZipFile

import pytest

from tools.local_backup import snapshot


@pytest.mark.skipif(sys.platform != "win32", reason="Windows local backup worker")
def test_project_backup_skips_unfinished_imports(tmp_path):
    project = tmp_path / "project"
    documents = project / "data" / "documents"
    staged = documents / ".import-pending"
    staged.mkdir(parents=True)
    (staged / "upload").write_bytes(b"unfinished")
    (documents / "1234567890abcdef.txt").write_bytes(b"saved lesson")

    archive = snapshot(project, tmp_path / "backups")

    with ZipFile(archive) as snapshot_zip:
        assert snapshot_zip.namelist() == ["data/documents/1234567890abcdef.txt"]
        assert snapshot_zip.read("data/documents/1234567890abcdef.txt") == b"saved lesson"
