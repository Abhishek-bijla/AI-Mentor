"""Start the real backend with every connection beyond this computer refused and written to a log.

Usage: python locked_server.py <log file>. Used by offline.spec.ts. Loopback stays open for the local model.
"""
import runpy
import sys
from pathlib import Path

LOG = Path(sys.argv[1])
LOCAL = {"127.0.0.1", "::1", "localhost", "", None, b"127.0.0.1", b"localhost", "0.0.0.0"}


def note(kind: str, target: object) -> None:
    with LOG.open("a", encoding="utf-8") as f:
        f.write(f"{kind} {target!r}\n")


def guard(event: str, args: tuple) -> None:
    if event == "socket.connect":
        host = args[1][0] if isinstance(args[1], tuple) else None
    elif event in ("socket.getaddrinfo", "socket.gethostbyname"):
        host = args[0]
    elif event == "socket.sendto":
        host = args[1][0] if isinstance(args[1], tuple) else None
    else:
        return
    if host in LOCAL:
        note("loopback", event)
        return
    note("external", (event, host))
    raise ConnectionRefusedError(f"blocked for the offline check: {host!r}")


LOG.write_text("", encoding="utf-8")
sys.addaudithook(guard)
if "--self-test" in sys.argv:
    import socket
    try:
        socket.create_connection(("192.0.2.1", 80), timeout=1)
    except ConnectionRefusedError:
        print("blocked")
    raise SystemExit
sys.argv = ["run.py"]
runpy.run_path(str(Path(__file__).resolve().parents[2] / "backend" / "run.py"), run_name="__main__")
