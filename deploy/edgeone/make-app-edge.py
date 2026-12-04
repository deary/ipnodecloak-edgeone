#!/usr/bin/env python3
"""Regenerate app.edge.mjs: the Express app from backend-server.js without its
boot sequence (dataset bootstrap, scheduler, app.listen()).

backend-server.js assembles every route and then calls bootBackend(). A Cloud
Function must not listen on the public port or download datasets, so everything
from the "// Boot sequence." marker on is dropped and the app is exported.
"""

import pathlib
import sys

ROOT = pathlib.Path(__file__).resolve().parents[2]
SOURCE = ROOT / "backend-server.js"
TARGET = ROOT / "app.edge.mjs"

MARKER = "// Boot sequence."


def main() -> int:
    source = SOURCE.read_text(encoding="utf-8")
    cut = source.find(MARKER)
    if cut < 0:
        print(f"marker {MARKER!r} not found in {SOURCE}", file=sys.stderr)
        return 1

    app = source[:cut]
    # @sentry/node is only imported behind SENTRY_DSN_BACKEND; drop the block so a
    # bundle without that dependency still builds.
    start = app.find("// Sentry error capture")
    if start >= 0:
        end = app.find("logger.info('", start)
        if end >= 0:
            end = app.find("}", end) + 1
            app = app[:start] + app[end:]

    TARGET.write_text(app.rstrip() + "\n\nexport default app;\n", encoding="utf-8")
    print(f"wrote {TARGET} ({app.count(chr(10))} lines)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
