"""Local document library: import (PDF/TXT/MD), page-aware chunking with stable IDs, SQLite FTS5 (BM25)
retrieval with citations, deletion with index cleanup, and evidence-checked quiz generation."""
from __future__ import annotations

import hashlib
import io
import json
import re
import shutil
import tempfile
from pathlib import Path
from threading import Lock
from typing import Any, BinaryIO

from app.db import Database, iso, utcnow

ALLOWED = {".pdf", ".txt", ".md"}
MAX_PDF_READ_BYTES = 64 * 1024 * 1024
PDF_TRAILER_BYTES = 1024 * 1024
MAX_PAGES = 3000
MAX_PAGE_CHARS = 200_000
MAX_TOTAL_CHARS = 5_000_000  # ~1,500 book pages; bounds chunk/FTS rows and memory
CHUNK_CHARS = 900
OVERLAP = 150


class LibraryError(Exception):
    def __init__(self, status: int, code: str, message: str):
        super().__init__(message)
        self.status, self.code, self.message = status, code, message


class PdfInput:
    """Keep pypdf's recovery reads from allocating the entire large upload."""

    def __init__(self, stream: BinaryIO, size: int):
        self.stream = stream
        self.size = size

    def seek(self, offset: int, whence: int = io.SEEK_SET) -> int:
        return self.stream.seek(offset, whence)

    def tell(self) -> int:
        return self.stream.tell()

    def read(self, count: int = -1) -> bytes:
        remaining = self.size - self.tell()
        if (remaining if count < 0 else min(remaining, count)) > MAX_PDF_READ_BYTES:
            raise LibraryError(413, "pdf_read_limit", "A PDF section exceeds the safe parsing limit.")
        return self.stream.read(count)


def extract_pages(filename: str, data: BinaryIO, size: int) -> tuple[list[str], str | None]:
    ext = Path(filename).suffix.lower()
    if ext == ".pdf":
        try:
            from pypdf import PdfReader
            if size > MAX_PDF_READ_BYTES:
                data.seek(-PDF_TRAILER_BYTES, io.SEEK_END)
                trailer = data.read(PDF_TRAILER_BYTES)
                if not re.search(rb"[\r\n]startxref[ \t\r\n]+[0-9]+[ \t\r\n]+%%EOF[ \t\r\n]*\Z", trailer):
                    raise LibraryError(422, "pdf_unreadable", "This large PDF has an invalid end-of-file marker.")
                data.seek(0)
                reader = PdfReader(PdfInput(data, size), strict=True)
            else:
                reader = PdfReader(data)
            if reader.is_encrypted:
                try:
                    reader.decrypt("")
                except Exception:
                    raise LibraryError(422, "pdf_encrypted", "This PDF is password-protected.")
            if len(reader.pages) > MAX_PAGES:
                raise LibraryError(413, "too_many_pages", f"PDFs with more than {MAX_PAGES} pages aren't supported.")
            pages, total = [], 0
            for p in reader.pages:
                t = (p.extract_text() or "")[:MAX_PAGE_CHARS]
                total += len(t)
                if total > MAX_TOTAL_CHARS:
                    raise LibraryError(413, "too_much_text", "This document has too much text to import.")
                pages.append(t)
            return pages, None
        except LibraryError:
            raise
        except Exception as e:
            raise LibraryError(422, "pdf_unreadable", f"Couldn't read this PDF: {str(e)[:120]}")
    reader = io.TextIOWrapper(data, encoding="utf-8", errors="replace", newline="")
    try:
        text = reader.read(MAX_TOTAL_CHARS + 1)
    finally:
        reader.detach()
    warning = None
    if len(text) > MAX_TOTAL_CHARS:
        text = text[:MAX_TOTAL_CHARS]
        warning = f"Only the first {MAX_TOTAL_CHARS:,} characters were indexed for search and tutoring."
    # Split long text files into pseudo-pages of ~3000 chars at paragraph boundaries; form-feed = page break.
    if "\f" in text:
        return text.split("\f"), warning
    pages, buf = [], ""
    for para in re.split(r"\n\s*\n", text):
        if len(buf) + len(para) > 3000 and buf:
            pages.append(buf)
            buf = ""
        buf += para + "\n\n"
    if buf.strip():
        pages.append(buf)
    return pages or [""], warning


def chunk_page(text: str) -> list[str]:
    text = re.sub(r"[ \t]+", " ", text)
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    if not text:
        return []
    chunks, start = [], 0
    while start < len(text):
        end = min(len(text), start + CHUNK_CHARS)
        if end < len(text):
            cut = max(text.rfind(". ", start, end), text.rfind("\n", start, end))
            if cut > start + CHUNK_CHARS // 2:
                end = cut + 1
        chunks.append(text[start:end].strip())
        if end >= len(text):
            break
        start = max(end - OVERLAP, start + 1)
    return [c for c in chunks if c]


def _fts_query(q: str) -> str:
    words = re.findall(r"[\w]+", q.lower())
    stop = {"the", "a", "an", "of", "to", "and", "or", "in", "is", "what", "how", "why", "does", "do", "explain",
            "me", "my", "it", "this", "that", "for", "on", "with", "using", "documents", "please", "simply", "cite"}
    terms = [w for w in words if w not in stop and len(w) > 1][:12]
    return " OR ".join(f'"{t}"' for t in terms)


class Library:
    def __init__(self, db: Database, data_dir: Path, max_bytes: int):
        self.db = db
        self.dir = data_dir / "documents"
        self.max_bytes = max_bytes
        self._storage_lock = Lock()

    def info(self, r) -> dict[str, Any]:
        d = {k: r[k] for k in ("id", "title", "filename", "pages", "chunks", "bytes", "created_at")}
        if r["warning"]:
            d["warning"] = r["warning"]
        return d

    def list(self) -> list[dict[str, Any]]:
        return [self.info(r) for r in self.db.q("SELECT * FROM documents ORDER BY created_at DESC")]

    def import_file(self, filename: str, data: BinaryIO) -> dict[str, Any]:
        safe = Path((filename or "document").replace("\\", "/")).name[-120:]
        ext = Path(safe).suffix.lower()
        if ext not in ALLOWED:
            raise LibraryError(415, "unsupported_type", "Only .pdf, .txt and .md files can be imported.")
        size = data.seek(0, io.SEEK_END)
        if size > self.max_bytes:
            raise LibraryError(413, "too_large", f"File exceeds the {self.max_bytes:,}-byte import limit.")
        if size == 0:
            raise LibraryError(422, "empty_file", "The file is empty.")

        data.seek(0)
        # The multipart upload is seekable and spills to disk. Hash it in bounded reads.
        doc_id = hashlib.file_digest(data, "sha256").hexdigest()[:16]
        existing = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
        if existing:
            return self.info(existing)

        data.seek(0)
        pages, warning = extract_pages(safe, data, size)
        rows = []
        for page, text in enumerate(pages, start=1):
            for idx, chunk in enumerate(chunk_page(text)):
                rows.append((f"{doc_id}:{page}:{idx}", doc_id, page, idx, chunk))
        if not rows and not warning:
            warning = "No extractable text (scanned PDF? OCR is not supported yet)."
        title = Path(safe).stem.replace("_", " ").strip() or safe
        stored = self.dir / f"{doc_id}{ext}"

        # Stage on the same volume for an atomic rename. Backups only see committed document paths.
        with tempfile.TemporaryDirectory(prefix=".import-", dir=self.dir) as temp_dir:
            staged = Path(temp_dir) / "upload"
            data.seek(0)
            with staged.open("wb") as out:
                shutil.copyfileobj(data, out, length=1024 * 1024)
            with self._storage_lock:
                moved = False
                try:
                    with self.db.tx() as c:
                        # A simultaneous import of identical content may have finished while we copied.
                        existing = c.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone()
                        if existing:
                            return self.info(existing)
                        staged.replace(stored)
                        moved = True
                        c.execute("INSERT INTO documents (id,title,filename,pages,chunks,bytes,stored_path,warning,created_at) "
                                  "VALUES (?,?,?,?,?,?,?,?,?)",
                                  (doc_id, title, safe, len(pages), len(rows), size, str(stored), warning, iso(utcnow())))
                        c.executemany("INSERT INTO chunks (id,document_id,page,idx,text) VALUES (?,?,?,?,?)", rows)
                        c.executemany("INSERT INTO chunks_fts (text, chunk_id) VALUES (?,?)",
                                      ((row[4], row[0]) for row in rows))
                        result = self.info(c.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())
                except BaseException:
                    if moved:
                        stored.unlink(missing_ok=True)
                    raise
        return result

    def delete(self, doc_id: str) -> None:
        with self._storage_lock:
            r = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
            if not r:
                raise LibraryError(404, "not_found", "Document not found")
            with self.db.tx() as c:
                c.execute("DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id=?)", (doc_id,))
                c.execute("DELETE FROM chunks WHERE document_id=?", (doc_id,))
                c.execute("DELETE FROM documents WHERE id=?", (doc_id,))
            # Restored profiles may still contain the source profile's absolute path.
            ext = Path(r["filename"]).suffix.lower()
            if ext in ALLOWED and re.fullmatch(r"[0-9a-f]{16}", doc_id):
                try:
                    (self.dir / f"{doc_id}{ext}").unlink(missing_ok=True)
                except OSError:
                    pass

    def search(self, query: str, k: int = 5, document_ids: list[str] | None = None) -> list[dict[str, Any]]:
        fq = _fts_query(query)
        if not fq:
            return []
        k = max(1, min(int(k), 20))
        sql = ("SELECT c.id, c.document_id, c.page, c.text, d.title, bm25(chunks_fts) AS rank FROM chunks_fts "
               "JOIN chunks c ON c.id = chunks_fts.chunk_id JOIN documents d ON d.id = c.document_id "
               "WHERE chunks_fts MATCH ?")
        params: list[Any] = [fq]
        if document_ids:
            sql += f" AND c.document_id IN ({','.join('?' * len(document_ids))})"
            params += document_ids
        sql += " ORDER BY rank LIMIT ?"
        params.append(k)
        out = []
        for r in self.db.q(sql, params):
            out.append({"chunk_id": r["id"], "document_id": r["document_id"], "title": r["title"], "page": r["page"],
                        "snippet": r["text"][:400], "score": round(-float(r["rank"]), 4), "_text": r["text"]})
        return out

    def pages(self, doc_id: str) -> list[dict[str, Any]]:
        if not self.db.q1("SELECT 1 FROM documents WHERE id=?", (doc_id,)):
            raise LibraryError(404, "not_found", "Document not found")
        out = []
        for r in self.db.q("SELECT page, MAX(CASE WHEN idx=0 THEN text END) AS first_chunk, "
                           "SUM(length(text)) AS chars FROM chunks WHERE document_id=? "
                           "GROUP BY page ORDER BY page", (doc_id,)):
            text = r["first_chunk"]
            if text is None:
                continue
            first = next((ln.strip() for ln in text.splitlines() if len(ln.strip()) > 3), text[:60])
            out.append({"page": r["page"], "heading": first[:80], "chars": r["chars"]})
        return out

    def page(self, doc_id: str, page: int) -> dict[str, Any]:
        d = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
        if not d:
            raise LibraryError(404, "not_found", "Document not found")
        rows = self.db.q("SELECT id, idx, text FROM chunks WHERE document_id=? AND page=? ORDER BY idx", (doc_id, page))
        if not rows:
            raise LibraryError(404, "page_not_found", f"Page {page} has no text.")
        text = rows[0]["text"]
        for r in rows[1:]:  # stitch chunks, removing the overlap
            nxt = r["text"]
            ov = next((k for k in range(min(len(text), len(nxt), OVERLAP + 50), 10, -1) if text.endswith(nxt[:k])), 0)
            text += ("" if ov else " ") + nxt[ov:]
        citation = {"chunk_id": rows[0]["id"], "document_id": doc_id, "title": d["title"], "page": page,
                    "snippet": text[:400], "score": 1.0}
        return {"title": d["title"], "page": page, "text": text, "citation": citation}

    def quiz_chunks(self, doc_id: str, n: int, page: int | None = None) -> list[Any]:
        if not self.db.q1("SELECT 1 FROM documents WHERE id=?", (doc_id,)):
            raise LibraryError(404, "not_found", "Document not found")
        sql = ("SELECT c.*, d.title FROM chunks c JOIN documents d ON d.id=c.document_id WHERE c.document_id=? "
               "AND length(c.text) > 120")
        params: list[Any] = [doc_id]
        if page is not None:
            sql += " AND c.page=?"
            params.append(page)
        rows = self.db.q(sql + " ORDER BY c.page, c.idx", params)
        if not rows:
            raise LibraryError(422, "no_text", "This document has no text to quiz on.")
        step = max(1, len(rows) // n)
        return [rows[i] for i in range(0, len(rows), step)][:n]


def _norm(s: str) -> str:
    return " ".join(re.sub(r"[^\w\s]", " ", s.lower()).split())


SENT_SPLIT = re.compile(r"(?<=[.!?।])\s+|\n+")


def snap_evidence(evidence: str, chunk_text: str, min_cover: float = 0.7) -> str | None:
    """Return the passage sentence that contains most of the evidence's words (>= min_cover), else None."""
    ev = set(_norm(evidence).split())
    if len(ev) < 3:
        return None
    best, best_cover = None, 0.0
    for sent in SENT_SPLIT.split(chunk_text):
        sent = sent.strip()
        words = set(_norm(sent).split())
        if len(_norm(sent)) < 12 or not words:
            continue
        cover = len(ev & words) / len(ev)
        # prefer the tightest sentence when two cover equally
        if cover > best_cover or (cover == best_cover and best is not None and len(sent) < len(best)):
            best, best_cover = sent, cover
    return best[:400] if best is not None and best_cover >= min_cover else None


def validate_quiz_question(q: dict, chunk_text: str) -> dict | None:
    """Accept a generated question only if its evidence is verbatim in the source chunk and its options are valid."""
    try:
        question = str(q["question"]).strip()
        options = [str(o).strip() for o in q["options"]]
        ans = int(q["answer_index"])
        evidence = str(q["evidence"]).strip()
    except (KeyError, TypeError, ValueError):
        return None
    if not question or len(options) != 4 or len(set(o.lower() for o in options)) != 4 or not 0 <= ans < 4:
        return None
    if evidence not in chunk_text:
        # Models often copy a sentence almost exactly (a changed word, a dropped clause). Snap to the real sentence so
        # the evidence shown is always genuine document text; the answer must still be supported by it (below).
        evidence = snap_evidence(evidence, chunk_text) or ""
    if len(_norm(evidence)) < 12:
        return None
    # The key must be the option best supported by the evidence (a poisoned passage can't just pick any index).
    ev = set(_norm(evidence).split())
    overlap = [len(set(_norm(o).split()) & ev) for o in options]
    if overlap[ans] == 0 or overlap[ans] < max(overlap):
        return None
    return {"question": question[:300], "options": [o[:200] for o in options], "answer_index": ans,
            "evidence": evidence[:400]}


def json_dumps(x: Any) -> str:
    return json.dumps(x, ensure_ascii=False)
