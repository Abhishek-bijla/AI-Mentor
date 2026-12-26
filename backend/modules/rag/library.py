"""Local document library: import (PDF/TXT/MD), page-aware chunking with stable IDs, SQLite FTS5 (BM25)
retrieval with citations, deletion with index cleanup, and evidence-checked quiz generation."""
from __future__ import annotations

import hashlib
import io
import json
import math
import re
import shutil
import tempfile
from pathlib import Path
from threading import Lock
from typing import Any, BinaryIO

from app.db import Database, iso, utcnow
from modules.rag import pages as provenance
from modules.tutor.pipeline import content_terms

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


def check_signature(ext: str, data: BinaryIO) -> None:
    """The first bytes must fit the file name, so a renamed program or archive is refused before anything reads it."""
    data.seek(0)
    head = data.read(65536)
    if ext == ".pdf":
        if b"%PDF-" not in head[:1024]:
            raise LibraryError(415, "wrong_type", "This file is named .pdf but isn't a PDF.")
    elif head.startswith((b"\xff\xfe", b"\xfe\xff")):
        raise LibraryError(415, "wrong_encoding", "This text file is saved as UTF-16. Save it as UTF-8 and import it again.")
    elif b"\x00" in head or head.startswith((b"%PDF-", b"PK\x03\x04", b"MZ")):
        raise LibraryError(415, "wrong_type", f"This file is named {ext} but isn't plain text.")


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


def extract_pages(filename: str, data: BinaryIO, size: int, labels: list[str] | None = None) -> tuple[list[str], str | None]:
    """Page texts and an optional warning. PDF page labels are appended to `labels` when the caller passes a list."""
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
            if labels is not None:
                labels.extend(provenance.pdf_labels(reader) or [])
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


def tidy(text: str) -> str:
    """The stored form of a page. Chunk offsets index into this string."""
    text = re.sub(r"[ \t]+", " ", text)
    return re.sub(r"\n{3,}", "\n\n", text).strip()


def chunk_spans(text: str) -> list[tuple[int, int, str]]:
    """(start, stop, text) windows over a tidied page. A heading always starts a new window, so a definition keeps its
    heading and a passage never mixes two sections."""
    text = tidy(text)
    if not text:
        return []
    starts = [0]
    for m in re.finditer(r"^(?:#{1,4} .+|(?:chapter|unit|section) [\dA-Z].*|\d{1,2}(?:\.\d{1,2})+ [A-Z].*)$", text, re.M | re.I):
        if m.start() - starts[-1] > 120:
            starts.append(m.start())
    out = []
    for lo, hi in zip(starts, starts[1:] + [len(text)]):
        start = lo
        while start < hi:
            end = min(hi, start + CHUNK_CHARS)
            if end < hi:
                cut = max(text.rfind(". ", start, end), text.rfind("\n", start, end))
                if cut > start + CHUNK_CHARS // 2:
                    end = cut + 1
            body = text[start:end]
            lead = len(body) - len(body.lstrip())
            if body.strip():
                out.append((start + lead, start + lead + len(body.strip()), body.strip()))
            if end >= hi:
                break
            start = max(end - OVERLAP, start + 1)
    return out


def chunk_page(text: str) -> list[str]:
    return [t for _, _, t in chunk_spans(text)]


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

        check_signature(ext, data)
        room = shutil.disk_usage(self.dir).free
        if room < size + 300_000_000:  # the copy, its index, and space for the next backup
            raise LibraryError(507, "disk_full", f"There isn't enough free disk space. Free up at least {(size + 300_000_000 - room) // 1_000_000 + 1} MB and try again.")

        data.seek(0)
        # The multipart upload is seekable and spills to disk. Hash it in bounded reads.
        doc_id = hashlib.file_digest(data, "sha256").hexdigest()[:16]
        existing = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
        known = existing and self.db.q1("SELECT 1 FROM document_info WHERE document_id=?", (doc_id,))
        if existing and known:
            return self.info(existing)

        data.seek(0)
        labels: list[str] = []
        pages, warning = extract_pages(safe, data, size, labels)
        details = provenance.describe(pages, labels)
        data.seek(0)
        full_hash = hashlib.file_digest(data, "sha256").hexdigest()
        rows, spans, heads = [], [], {}
        for page, text in enumerate(pages, start=1):
            for idx, (start, stop, chunk) in enumerate(chunk_spans(text)):
                cid = f"{doc_id}:{page}:{idx}"
                rows.append((cid, doc_id, page, idx, chunk))
                spans.append((cid, start, stop))
                heads[cid] = details[page - 1].heading or ""
        blank = [i for i, d in enumerate(details, start=1) if d.quality == "empty"]
        poor = [i for i, d in enumerate(details, start=1) if d.quality == "poor"]
        if not rows and not warning:
            warning = "No extractable text (scanned PDF? OCR is not supported yet)."
        elif safe.lower().endswith(".pdf") and len(blank) > max(2, len(pages) // 10):
            warning = f"{len(blank)} of {len(pages)} pages have no readable text (likely scans). The tutor can't use those pages."
        if poor and rows:
            warning = " ".join(filter(None, [warning, f"Text on {len(poor)} page(s) looks garbled, so check it against the original: "
                                             + ", ".join(map(str, poor[:8])) + ("…" if len(poor) > 8 else "")]))
        page_rows = [(doc_id, i, d.printed, d.heading, d.quality) for i, d in enumerate(details, start=1)]
        info_row = (doc_id, full_hash, provenance.edition(pages))

        def index(c) -> None:
            c.executemany("INSERT INTO chunks (id,document_id,page,idx,text) VALUES (?,?,?,?,?)", rows)
            # The heading is searchable with every passage below it, but the stored passage stays exactly as printed.
            c.executemany("INSERT INTO chunks_fts (text, chunk_id) VALUES (?,?)",
                          ((f"{heads[r[0]]}\n{r[4]}" if heads[r[0]] not in r[4] else r[4], r[0]) for r in rows))
            c.executemany("INSERT INTO chunk_offsets VALUES (?,?,?)", spans)
            c.executemany("INSERT INTO document_pages VALUES (?,?,?,?,?)", page_rows)
            c.execute("INSERT INTO document_info VALUES (?,?,?)", info_row)

        if existing:  # imported by an older version: rebuild its index with page details, same identity and history
            with self._storage_lock, self.db.tx() as c:
                self._drop_index(c, doc_id)
                index(c)
                c.execute("UPDATE documents SET chunks=?, warning=? WHERE id=?", (len(rows), warning, doc_id))
            return self.info(self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,)))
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
                        index(c)
                        result = self.info(c.execute("SELECT * FROM documents WHERE id=?", (doc_id,)).fetchone())
                except BaseException:
                    if moved:
                        stored.unlink(missing_ok=True)
                    raise
        return result

    @staticmethod
    def _drop_index(c, doc_id: str) -> None:
        c.execute("DELETE FROM chunks_fts WHERE chunk_id IN (SELECT id FROM chunks WHERE document_id=?)", (doc_id,))
        for t in ("chunks", "document_pages", "document_info"):  # chunk_offsets follow their chunk
            c.execute(f"DELETE FROM {t} WHERE document_id=?", (doc_id,))

    def older_versions(self, doc_id: str) -> list[dict[str, Any]]:
        """Other documents that look like the same book, so the learner can replace one instead of mixing them."""
        docs = {d["id"]: d for d in self.list()}
        me = docs.get(doc_id)
        return [{"id": d["id"], "title": d["title"]} for d in docs.values() if me and d["id"] != doc_id
                and (d["filename"].lower() == me["filename"].lower() or provenance.same_book(d["title"], me["title"]))]

    def original(self, doc_id: str) -> Path:
        r = self.db.q1("SELECT filename FROM documents WHERE id=?", (doc_id,))
        ext = Path(r["filename"]).suffix.lower() if r else ""
        p = self.dir / f"{doc_id}{ext}"
        if not r or ext not in ALLOWED or not re.fullmatch(r"[0-9a-f]{16}", doc_id) or not p.is_file():
            raise LibraryError(404, "not_found", "The original file isn't available.")
        return p

    def delete(self, doc_id: str) -> None:
        with self._storage_lock:
            r = self.db.q1("SELECT * FROM documents WHERE id=?", (doc_id,))
            if not r:
                raise LibraryError(404, "not_found", "Document not found")
            with self.db.tx() as c:
                self._drop_index(c, doc_id)
                c.execute("DELETE FROM documents WHERE id=?", (doc_id,))
            # Restored profiles may still contain the source profile's absolute path.
            ext = Path(r["filename"]).suffix.lower()
            if ext in ALLOWED and re.fullmatch(r"[0-9a-f]{16}", doc_id):
                try:
                    (self.dir / f"{doc_id}{ext}").unlink(missing_ok=True)
                except OSError:
                    pass

    def _match(self, fts: str, scope: list[str] | None, k: int) -> list[Any]:
        # The index ranks first and only the best passages are read. With chosen books, the book has to be checked before the cut.
        if scope:
            best = ("SELECT chunks_fts.rowid AS row, chunk_id, bm25(chunks_fts) AS score FROM chunks_fts JOIN chunks ON chunks.id = chunk_id "
                    f"WHERE chunks_fts MATCH ? AND document_id IN ({','.join('?' * len(scope))}) ORDER BY score LIMIT ?")
        else:
            best = ("SELECT f.rowid AS row, f.chunk_id, b.score FROM (SELECT rowid AS row, rank AS score FROM chunks_fts "
                    "WHERE chunks_fts MATCH ? ORDER BY rank LIMIT ?) b JOIN chunks_fts f ON f.rowid = b.row")
        return self.db.q("SELECT c.id, c.document_id, c.page, c.text, d.title, b.score AS rank, b.row AS fts_row, p.printed, p.heading, p.quality, "
                         f"i.edition FROM ({best}) b JOIN chunks c ON c.id = b.chunk_id JOIN documents d ON d.id = c.document_id "
                         "LEFT JOIN document_pages p ON p.document_id = c.document_id AND p.page = c.page "
                         "LEFT JOIN document_info i ON i.document_id = c.document_id ORDER BY b.score", [fts, *(scope or []), k])

    @staticmethod
    def citation(r: Any, score: float) -> dict[str, Any]:
        out = {"chunk_id": r["id"], "document_id": r["document_id"], "title": r["title"], "page": r["page"],
               "snippet": r["text"][:400], "score": round(score, 4), "_text": r["text"]}
        for k in ("printed", "heading", "edition"):
            if r[k]:
                out[k] = r[k]
        if r["quality"] == "poor":
            out["unreliable"] = True
        return out

    def search(self, query: str, k: int = 5, document_ids: list[str] | None = None) -> list[dict[str, Any]]:
        return self.evidence(query, k, document_ids)["hits"]

    def evidence(self, query: str, k: int = 4, document_ids: list[str] | None = None) -> dict[str, Any]:
        """Passages for a question, plus whether they are about it. A passage must contain at least half of the question's
        topic words, weighted by how rare they are, before the tutor may treat it as support."""
        terms = content_terms(query)
        empty = {"hits": [], "enough": False, "missing": terms, "conflict": False}
        if not terms:
            return empty
        k = max(1, min(int(k), 20))
        rows = self._match(" OR ".join(f'"{t}"' for t in terms), document_ids, 40)
        if not rows:
            return empty
        where = f" AND c.document_id IN ({','.join('?' * len(document_ids))})" if document_ids else ""
        total = self.db.q1("SELECT COUNT(*) n FROM chunks c WHERE 1=1" + where, document_ids or [])["n"]
        ids = [r["id"] for r in rows]
        by_row = {r["fts_row"]: r["id"] for r in rows}
        weight, having = {}, {}
        for t in terms:
            found = {r[0] for r in self.db.q("SELECT rowid FROM chunks_fts WHERE chunks_fts MATCH ?", (f'"{t}"',))}
            df = len(found) if not document_ids else self.db.q1(
                "SELECT COUNT(*) n FROM chunks_fts JOIN chunks c ON c.id=chunks_fts.chunk_id WHERE chunks_fts MATCH ?" + where, [f'"{t}"', *document_ids])["n"]
            weight[t] = math.log(1 + (total + 1) / (df + 0.5))
            having[t] = {cid for row, cid in by_row.items() if row in found}
        whole = sum(weight.values())
        cover = {i: sum(w for t, w in weight.items() if i in having[t]) / whole for i in ids}
        best = max(cover.values())
        ranked = sorted(rows, key=lambda r: (-round(cover[r["id"]], 2), r["rank"]))
        kept = [r for r in ranked if cover[r["id"]] >= 0.6 * best][:k]
        books = {r["document_id"]: (r["title"], r["edition"]) for r in kept}
        pairs = list(books.values())
        conflict = any(provenance.same_book(a[0], b[0]) for n, a in enumerate(pairs) for b in pairs[n + 1:])
        return {"hits": [self.citation(r, cover[r["id"]]) for r in kept], "enough": best >= 0.5,
                "missing": [t for t in terms if not having[t]], "conflict": conflict}

    def passages(self, chunk_ids: list[str]) -> list[dict[str, Any]]:
        out = []
        for cid in chunk_ids[:8]:
            r = self.db.q1("SELECT c.id, c.document_id, c.page, c.text, d.title, p.printed, p.heading, p.quality, i.edition FROM chunks c "
                           "JOIN documents d ON d.id=c.document_id LEFT JOIN document_pages p ON p.document_id=c.document_id AND p.page=c.page "
                           "LEFT JOIN document_info i ON i.document_id=c.document_id WHERE c.id=?", (cid,))
            if r:
                out.append(self.citation(r, 1.0))
        return out

    def exists(self, chunk_id: str) -> bool:
        return self.db.q1("SELECT 1 FROM chunks WHERE id=?", (chunk_id,)) is not None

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
        rows = self.db.q("SELECT c.id, c.idx, c.text, o.start, o.stop FROM chunks c LEFT JOIN chunk_offsets o ON o.chunk_id=c.id "
                         "WHERE c.document_id=? AND c.page=? ORDER BY c.idx", (doc_id, page))
        if not rows:
            raise LibraryError(404, "page_not_found", f"Page {page} has no text.")
        text = rows[0]["text"]
        end = rows[0]["stop"]
        for r in rows[1:]:
            if end is not None and r["start"] is not None:
                text += r["text"][end - r["start"]:] if r["start"] < end else "\n\n" + r["text"]
                end = max(end, r["stop"])
                continue
            # Imported by an older version, without offsets: stitch chunks, removing the overlap
            nxt = r["text"]
            ov = next((k for k in range(min(len(text), len(nxt), OVERLAP + 50), 10, -1) if text.endswith(nxt[:k])), 0)
            text += ("" if ov else " ") + nxt[ov:]
        citation = {"chunk_id": rows[0]["id"], "document_id": doc_id, "title": d["title"], "page": page,
                    "snippet": text[:400], "score": 1.0}
        meta = self.db.q1("SELECT printed, heading, quality FROM document_pages WHERE document_id=? AND page=?", (doc_id, page))
        if meta:
            citation.update({k: meta[k] for k in ("printed", "heading") if meta[k]})
        return {"title": d["title"], "page": page, "text": text, "citation": citation, "pages": d["pages"],
                "printed": meta["printed"] if meta else None, "heading": meta["heading"] if meta else None,
                "quality": meta["quality"] if meta else "ok", "is_pdf": d["filename"].lower().endswith(".pdf")}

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
