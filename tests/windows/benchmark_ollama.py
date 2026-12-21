"""Measure the MentorOS model using Ollama's local API. Requires Windows and Python 3.11+."""
import argparse
import ctypes
from ctypes import wintypes
import json
from pathlib import Path
from statistics import median
import subprocess
from threading import Event, Thread
from time import perf_counter
from urllib.request import build_opener, ProxyHandler, Request

MODEL = "gpt-oss:20b"
THINK = "low"
PROMPT = "Explain a Python for loop to a beginner in 5 sentences."
BASE_URL = "http://127.0.0.1:11434"
OPENER = build_opener(ProxyHandler({}))
ALLOCATION_FIELDS = ("size", "size_vram", "context_length", "digest")
PAGING_FIELDS = ("pages_read_from_disk", "page_read_operations", "pages_written_to_disk",
                 "page_write_operations", "pagefile_usage_mib")


class PerformanceInformation(ctypes.Structure):
    _fields_ = (
        [("size", wintypes.DWORD)]
        + [(name, ctypes.c_size_t) for name in (
            "commit_total", "commit_limit", "commit_peak", "physical_total", "physical_available",
            "system_cache", "kernel_total", "kernel_paged", "kernel_nonpaged", "page_size",
        )]
        + [(name, wintypes.DWORD) for name in ("handle_count", "process_count", "thread_count")]
    )


def read_memory():
    status = PerformanceInformation()
    status.size = ctypes.sizeof(status)
    if not ctypes.windll.psapi.GetPerformanceInfo(ctypes.byref(status), status.size):
        raise ctypes.WinError()
    gib_per_page = status.page_size / 2**30
    return (
        status.physical_available * gib_per_page,
        (status.commit_limit - status.commit_total) * gib_per_page,
    )


def read_windows_paging():
    # These counters cover the whole system and include memory-mapped files.
    command = r"""
$ErrorActionPreference = 'Stop'
$memory = Get-CimInstance Win32_PerfRawData_PerfOS_Memory
$pagefiles = @(Get-CimInstance Win32_PageFileUsage)
[ordered]@{
    pages_read_from_disk = $memory.PagesInputPersec
    page_read_operations = $memory.PageReadsPersec
    pages_written_to_disk = $memory.PagesOutputPersec
    page_write_operations = $memory.PageWritesPersec
    pagefile_usage_mib = [int64]($pagefiles | Measure-Object CurrentUsage -Sum).Sum
} | ConvertTo-Json -Compress
"""
    try:
        result = subprocess.run(
            ["powershell.exe", "-NoProfile", "-NonInteractive", "-Command", command],
            capture_output=True, text=True, check=True, timeout=10,
            creationflags=subprocess.CREATE_NO_WINDOW,
        )
        counters = json.loads(result.stdout)
        if not isinstance(counters, dict) or any(type(counters.get(key)) is not int for key in PAGING_FIELDS):
            return None
        return counters
    except (OSError, subprocess.SubprocessError, ValueError):
        return None


def paging_delta(before, after):
    if before is None or after is None:
        return None
    delta = {key: after[key] - before[key] for key in PAGING_FIELDS}
    for key in PAGING_FIELDS[:-1]:
        if delta[key] < 0:
            delta[key] = None  # Counter reset or wrap. Pagefile usage is a gauge and may fall.
    return delta


def api(path, data=None, timeout=20):
    body = None if data is None else json.dumps(data).encode()
    request = Request(BASE_URL + path, data=body, headers={"Content-Type": "application/json"})
    with OPENER.open(request, timeout=timeout) as response:
        return json.load(response)


def generate(context):
    payload = {
        "model": MODEL, "prompt": PROMPT, "stream": True, "think": THINK,
        "keep_alive": "5m", "options": {"num_ctx": context},
    }
    request = Request(BASE_URL + "/api/generate", data=json.dumps(payload).encode(),
                      headers={"Content-Type": "application/json"})
    first_visible = None
    started = perf_counter()
    with OPENER.open(request, timeout=300) as response:
        for line in response:
            if not line.strip():
                continue
            chunk = json.loads(line)
            if chunk.get("error"):
                raise RuntimeError("Ollama returned an error during the benchmark stream")
            if first_visible is None and chunk.get("response", "").strip():
                first_visible = perf_counter() - started
            if chunk.get("done"):
                if chunk.get("done_reason") != "stop" or first_visible is None:
                    raise RuntimeError("Ollama did not return a complete explanation")
                return chunk, first_visible, perf_counter() - started
    raise RuntimeError("Ollama closed the benchmark stream before completion")


def read_allocations(timeout=3):
    return {
        model["name"]: {key: model.get(key) for key in ALLOCATION_FIELDS}
        for model in api("/api/ps", timeout=timeout)["models"]
    }


def sample_memory(stop, samples):
    while not stop.wait(0.25):
        samples.append(read_memory())


def sample_allocations(stop, observations):
    while not stop.wait(0.5):
        try:
            allocations = read_allocations()
        except (OSError, ValueError, KeyError):
            continue
        if not stop.is_set() and MODEL in allocations:
            observations.append(allocations)


def installed_model():
    for model in api("/api/tags")["models"]:
        if model["name"] == MODEL and model.get("digest"):
            return model
    raise RuntimeError(f"Ollama has no installed {MODEL} model with a digest")


def cache_state(initial, context, digest):
    if initial is None:
        return "cold"
    if initial.get("digest") and initial["digest"] != digest:
        return "model-mismatch"
    if initial.get("context_length") is None:
        return "unknown-context"
    return "warm" if initial["context_length"] == context else "context-mismatch"


def benchmark(context):
    installed = installed_model()
    digest = installed["digest"]
    version = api("/api/version")
    before = tuple(round(value, 2) for value in read_memory())
    runs = []
    for index in range(3):
        paging_before = read_windows_paging()
        initial = read_allocations(timeout=20).get(MODEL)
        memory_before = read_memory()
        stop = Event()
        samples = [memory_before]
        observations = []
        monitors = (
            Thread(target=sample_memory, args=(stop, samples), daemon=True),
            Thread(target=sample_allocations, args=(stop, observations), daemon=True),
        )
        for monitor in monitors:
            monitor.start()
        try:
            result, first_visible, elapsed = generate(context)
            stop.set()
            memory_after = read_memory()
            paging_after = read_windows_paging()
        finally:
            stop.set()
            for monitor in monitors:
                monitor.join(5)
        samples.append(memory_after)
        if not result.get("eval_count") or not result.get("eval_duration"):
            raise RuntimeError("Ollama did not return generation token timings")
        if observations:
            processors = observations[-1]
            allocation_sample = "during-generation"
        else:
            processors = {}
            allocation_sample = None
        if processors.get(MODEL, {}).get("context_length") != context:
            try:
                after_allocations = read_allocations()
            except (OSError, ValueError, KeyError):
                after_allocations = {}
            if MODEL in after_allocations:
                processors = after_allocations
                allocation_sample = "after-generation"
        allocation = processors.get(MODEL, {})
        if allocation.get("digest") and allocation["digest"] != digest:
            raise RuntimeError("Ollama reported a different running model digest")
        run = {
            "run": index + 1,
            "initially_loaded": initial is not None,
            "load_state": cache_state(initial, context, digest),
            "initial_context_length": None if initial is None else initial.get("context_length"),
            "load_seconds": round(result["load_duration"] / 1e9, 2),
            "total_seconds": round(result["total_duration"] / 1e9, 2),
            "request_seconds": round(elapsed, 2),
            "first_visible_text_seconds": round(first_visible, 3),
            "prompt_eval_count": result.get("prompt_eval_count"),
            "prompt_tokens_per_sec": round(result.get("prompt_eval_count", 0) * 1e9 / result["prompt_eval_duration"], 2)
            if result.get("prompt_eval_duration") else None,
            "eval_tokens_per_sec": result["eval_count"] * 1e9 / result["eval_duration"],
            "min_available_physical_gib": round(min(sample[0] for sample in samples), 2),
            "min_available_commit_gib": round(min(sample[1] for sample in samples), 2),
            "available_physical_delta_gib": round(memory_after[0] - memory_before[0], 2),
            "available_commit_delta_gib": round(memory_after[1] - memory_before[1], 2),
            "memory_sample_count": len(samples),
            "windows_paging_delta": paging_delta(paging_before, paging_after),
            "model_allocation": processors,
            "allocation_sample": allocation_sample,
            "context_confirmed": allocation.get("context_length") == context,
        }
        runs.append(run)
        print(json.dumps(run), flush=True)
    if installed_model()["digest"] != digest:
        raise RuntimeError("Ollama model digest changed during the benchmark")
    return {
        "model": MODEL, "context": context, "think": THINK, "ollama": version,
        "installed_model": installed,
        "before_available_physical_and_commit_gib": before, "runs": runs,
        "median_eval_tokens_per_sec": median(run["eval_tokens_per_sec"] for run in runs),
        "all_contexts_confirmed": all(run["context_confirmed"] for run in runs),
        "pagefile_io_measured": False,
    }


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--context", type=int, choices=(2048, 4096), default=4096)
    parser.add_argument("--output", type=Path, required=True)
    args = parser.parse_args()
    summary = benchmark(args.context)
    with args.output.open("w", encoding="utf-8") as output:
        json.dump(summary, output, indent=2)
        output.write("\n")
