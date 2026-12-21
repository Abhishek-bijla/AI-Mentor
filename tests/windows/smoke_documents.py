"""Check MentorOS document import, page citations and persistence across restarts."""
import argparse
from dataclasses import dataclass
import json
from pathlib import Path
import re
from tempfile import NamedTemporaryFile
from urllib.parse import quote, urlencode
from uuid import uuid4

from smoke_learning import MentorApi, SmokeFailure, require


@dataclass(frozen=True)
class Fixture:
    filename: str
    mime: str
    data: bytes
    terms: tuple[str, ...]


def fixture_pdf(lines):
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 2 /Kids [4 0 R 6 0 R] >>",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for line in lines:
        stream = f"BT /F1 12 Tf 72 720 Td ({line}) Tj ET\n".encode("ascii")
        contents = len(objects) + 2
        objects.append((
            "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] "
            f"/Resources << /Font << /F1 3 0 R >> >> /Contents {contents} 0 R >>"
        ).encode("ascii"))
        objects.append(f"<< /Length {len(stream)} >>\nstream\n".encode("ascii") + stream + b"endstream")

    pdf = bytearray(b"%PDF-1.4\n")
    offsets = []
    for object_id, content in enumerate(objects, start=1):
        offsets.append(len(pdf))
        pdf.extend(f"{object_id} 0 obj\n".encode("ascii") + content + b"\nendobj\n")
    xref = len(pdf)
    count = len(objects) + 1
    pdf.extend(f"xref\n0 {count}\n0000000000 65535 f \n".encode("ascii"))
    for offset in offsets:
        pdf.extend(f"{offset:010d} 00000 n \n".encode("ascii"))
    pdf.extend(f"trailer\n<< /Size {count} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n".encode("ascii"))
    return bytes(pdf)


FIXTURES = (
    Fixture("mentor-rag-pages.pdf", "application/pdf", fixture_pdf((
        "The assigned color for sunpetalbracket is amber.",
        "The assigned color for moonspindlerivet is copper.",
    )), ("sunpetalbracket", "moonspindlerivet")),
    Fixture("mentor-rag-control.txt", "text/plain",
            b"The assigned color for glinttracelatch is violet.\n", ("glinttracelatch",)),
    Fixture("mentor-rag-control.md", "text/markdown",
            b"# Marker registry\n\nThe assigned color for driftcoilmarker is indigo.\n", ("driftcoilmarker",)),
)


def import_document(api, fixture):
    boundary = uuid4().hex
    header = (
        f"--{boundary}\r\n"
        f'Content-Disposition: form-data; name="file"; filename="{fixture.filename}"\r\n'
        f"Content-Type: {fixture.mime}\r\n\r\n"
    )
    body = header.encode("ascii") + fixture.data + f"\r\n--{boundary}--\r\n".encode("ascii")
    response = api.read("/api/documents/import", body, content_type=f"multipart/form-data; boundary={boundary}")
    entry = json.loads(response)
    require(entry["filename"] == fixture.filename and entry["bytes"] == len(fixture.data),
            f"Wrong import metadata for {fixture.filename}")
    require(isinstance(entry["id"], str) and bool(entry["id"]), f"Missing ID for {fixture.filename}")
    return entry


def verify_import(entry, fixture):
    require(entry["chunks"] > 0 and not entry.get("warning"), f"Extraction failed for {fixture.filename}")
    if fixture.mime == "application/pdf":
        require(entry["pages"] == len(fixture.terms), f"Wrong PDF page count for {fixture.filename}")


def save_state(path, imported):
    state_file = NamedTemporaryFile(mode="w", encoding="utf-8", dir=path.parent, delete=False)
    temp_path = Path(state_file.name)
    try:
        with state_file:
            json.dump(imported, state_file, indent=2)
        temp_path.replace(path)
    finally:
        temp_path.unlink(missing_ok=True)


def search(api, term):
    return api.json(f'/api/documents/search?{urlencode({"q": term, "k": 5})}')


def document_identity(entry):
    return entry["id"], entry["filename"], entry["bytes"], entry["created_at"]


def verify(api, imported, pdf_deleted):
    expected = {name: document_identity(entry) for name, entry in imported.items()
                if not pdf_deleted or not name.endswith(".pdf")}
    listed = api.json("/api/documents")
    require(len(listed) == len(expected) and
            {entry["filename"]: document_identity(entry) for entry in listed} == expected,
            "Fixture documents do not match the library")
    for fixture in FIXTURES:
        for page, term in enumerate(fixture.terms, start=1):
            hits = search(api, term)
            if fixture.filename not in expected:
                require(not hits, f"Deleted document still appears for {term}")
                continue
            entry = imported[fixture.filename]
            prefix = f'{entry["id"]}:{page}:'
            require(bool(hits), f"No citation for {term}")
            for citation in hits:
                require(citation["document_id"] == entry["id"] and citation["page"] == page
                        and citation["title"] == entry["title"], f"Wrong document or page for {term}")
                require(re.fullmatch(re.escape(prefix) + r"\d+", citation["chunk_id"]) is not None,
                        f"Invalid citation chunk ID for {term}")
                require(term in citation["snippet"].lower() and type(citation["score"]) in (int, float),
                        f"Invalid snippet or score for {term}")
    require(not search(api, "cloudbogglenonmatch"), "Unmatched marker returned a citation")


def delete(api, document_id):
    response = api.read(f"/api/documents/{quote(document_id, safe='')}", method="DELETE")
    require(json.loads(response) == {"deleted": True}, "Fixture document was not deleted")


def cleanup(api, imported):
    listed = api.json("/api/documents")
    recorded = {document_identity(entry) for entry in imported.values()}
    identities = {document_identity(entry) for entry in listed}
    require(len(listed) == len(identities) and identities <= recorded,
            "Cleanup requires a disposable profile containing only recorded fixture documents")
    for entry in listed:
        delete(api, entry["id"])
    require(not api.json("/api/documents"), "Fixture cleanup left documents in the library")


def run(api, args):
    require(api.json("/api/health")["features"]["rag"] == "fts5-bm25", "FTS5 BM25 is unavailable")
    if args.phase == "import":
        require(not args.state.exists(), "Use a new state path for a fresh fixture run")
        require(not api.json("/api/documents"), "Use a disposable profile with an empty library")
        with args.state.open("x", encoding="utf-8") as state_file:
            json.dump({}, state_file)
        imported = {}
        for fixture in FIXTURES:
            entry = import_document(api, fixture)
            require(all(entry["id"] != item["id"] for item in imported.values()),
                    "Imports returned duplicate IDs")
            imported[fixture.filename] = entry
            save_state(args.state, imported)
            verify_import(entry, fixture)
        verify(api, imported, pdf_deleted=False)
        print("PASS: three imports and four searchable fixture pages")
        return

    imported = json.loads(args.state.read_text(encoding="utf-8"))
    fixtures = {fixture.filename: fixture for fixture in FIXTURES}
    require(isinstance(imported, dict) and imported.keys() <= fixtures.keys()
            and all(entry["filename"] == name and entry["bytes"] == len(fixtures[name].data)
                    for name, entry in imported.items()), "Invalid fixture state")
    if args.phase == "cleanup":
        cleanup(api, imported)
        print("PASS: fixture cleanup")
        return
    require(imported.keys() == fixtures.keys(), "Fixture state is incomplete")
    if args.phase == "delete-pdf":
        verify(api, imported, pdf_deleted=False)
        pdf = next(fixture for fixture in FIXTURES if fixture.mime == "application/pdf")
        delete(api, imported[pdf.filename]["id"])
        verify(api, imported, pdf_deleted=True)
        print("PASS: persisted imports, immediate PDF deletion and control documents")
    else:
        verify(api, imported, pdf_deleted=True)
        cleanup(api, {name: entry for name, entry in imported.items() if not name.endswith(".pdf")})
        print("PASS: persisted PDF deletion, searchable controls and fixture cleanup")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--port", type=int, default=8765)
    parser.add_argument("--state", type=Path, required=True, help="state file outside learner data")
    parser.add_argument("phase", choices=("import", "delete-pdf", "verify-deletion", "cleanup"),
                        help="use cleanup after a failed run to remove recorded fixtures")
    args = parser.parse_args()
    try:
        run(MentorApi(args.port), args)
    except (SmokeFailure, OSError, ValueError, KeyError, TypeError) as error:
        parser.exit(1, f"FAIL: {error}\n")


if __name__ == "__main__":
    main()
