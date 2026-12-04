"""Record pass on base: declared backend GETs go upstream and are kept, writes are blocked.

Load after remap.py, so a kept flow carries the origin the app asked for.
"""

import json
from collections.abc import Sequence

from mitmproxy import ctx, http, io

SCRUBBED = ("authorization", "cookie", "set-cookie")


class Record:
    def load(self, loader) -> None:
        loader.add_option("backend_hosts", Sequence[str], [], "hosts the app's own backend serves")
        loader.add_option("recording", str, "recording.flows", "flows kept for replay")
        loader.add_option("blocked", str, "blocked.jsonl", "JSONL, one line per blocked or refused request")

    def running(self) -> None:
        self.writer = io.FlowWriter(open(ctx.options.recording, "wb"))

    def request(self, flow: http.HTTPFlow) -> None:
        backend = flow.request.pretty_host in ctx.options.backend_hosts
        if backend and flow.request.method == "GET":
            flow.metadata["upstream"] = True
            return
        flow.response = http.Response.make(403 if backend else 404)
        with open(ctx.options.blocked, "a") as blocked:
            blocked.write(json.dumps({"method": flow.request.method, "url": flow.request.pretty_url, "backend": backend}) + "\n")

    def response(self, flow: http.HTTPFlow) -> None:
        if not flow.metadata.get("upstream"):
            return
        kept = flow.copy()
        for name in SCRUBBED:
            kept.request.headers.pop(name, None)
            kept.response.headers.pop(name, None)
        self.writer.add(kept)

    def done(self) -> None:
        self.writer.fo.close()


addons = [Record()]
