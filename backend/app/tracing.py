"""OpenTelemetry spans, written to data/logs/traces.jsonl on this computer and nowhere else.

FastAPI can also send spans, metrics and error texts to an address taken from environment variables. That is switched off here,
and only the fields in KEEP are written, because the standard ones include addresses with search words."""
from __future__ import annotations

import json
import logging
from logging.handlers import RotatingFileHandler
from pathlib import Path
from typing import Any

from opentelemetry import trace
from opentelemetry.sdk.resources import Resource
from opentelemetry.sdk.trace import TracerProvider
from opentelemetry.sdk.trace.export import BatchSpanProcessor, SpanExporter, SpanExportResult

KEEP = {"http.route", "http.request.method", "http.response.status_code", "error.type", "mentoros.passages", "mentoros.outcome"}


class LocalFile(SpanExporter):
    def __init__(self, folder: Path):
        self.log = logging.Logger("mentoros.traces")
        self.handler = RotatingFileHandler(folder / "traces.jsonl", maxBytes=2_000_000, backupCount=2, encoding="utf-8", delay=True)
        self.handler.setFormatter(logging.Formatter("%(message)s"))
        self.handler.handleError = lambda record: None
        self.log.addHandler(self.handler)

    def export(self, spans: Any) -> SpanExportResult:
        for s in spans:
            attrs = {k: v for k, v in (s.attributes or {}).items() if k in KEEP}
            name = " ".join(str(attrs[k]) for k in ("http.request.method", "http.route") if k in attrs) or (s.name if s.name.startswith("answer") else "request")
            self.log.info(json.dumps({"trace": f"{s.context.trace_id:032x}", "span": f"{s.context.span_id:016x}", "parent": f"{s.parent.span_id:016x}" if s.parent else None,
                                      "name": name, "start_ns": s.start_time, "ms": round((s.end_time - s.start_time) / 1e6, 1), **attrs}))
        return SpanExportResult.SUCCESS

    def shutdown(self) -> None:
        self.handler.close()


def provider(folder: Path) -> TracerProvider:
    p = TracerProvider(resource=Resource({"service.name": "mentoros"}), shutdown_on_exit=False)
    p.add_span_processor(BatchSpanProcessor(LocalFile(folder)))
    return p


def fastapi_options(p: TracerProvider) -> dict[str, Any]:
    quiet = ("/api/health", "/api/live", "/api/ready")
    return {"tracer_provider": p, "auto_configure": False, "metrics": False, "logs": False, "operation_spans": False,
            "exclude": lambda scope: scope.get("path") in quiet or not str(scope.get("path", "")).startswith("/api/")}


def add_answer(p: TracerProvider, parent: Any, start_ns: int, spans: dict[str, Any], passages: int) -> None:
    """The parts of one answer as child spans: preparing the question, waiting for the model, first text, writing."""
    tracer = p.get_tracer("mentoros")
    marks = [("answer: find passages and build the prompt", "prepared_ms"), ("answer: wait for the model", "queue_left_ms"),
             ("answer: until the first text", "first_text_ms"), ("answer: write the rest", "finished_ms")]
    at = 0
    for name, key in marks:
        if key not in spans:
            continue
        s = tracer.start_span(name, context=trace.set_span_in_context(parent), start_time=start_ns + at * 1_000_000,
                              attributes={"mentoros.passages": passages, "mentoros.outcome": spans.get("error", "ok")})
        at = max(at, spans[key])
        s.end(start_ns + at * 1_000_000)
