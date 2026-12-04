import json
from collections.abc import Sequence

from mitmproxy import ctx, http, io

SCRUBBED = ("authorization", "cookie", "set-cookie")


class Record:
    def load(self, loader) -> None:
        loader.add_option("backend_hosts", Sequence[str], [], "hosts the app's own backend serves")
        loader.add_option("recording", str, "recording.flows", "file the kept flows are written to")
        loader.add_option("refused", str, "refused.jsonl", "JSONL file, one line per request kept from upstream")

    def running(self) -> None:
        self.writer = io.FlowWriter(open(ctx.options.recording, "wb"))

    def request(self, flow: http.HTTPFlow) -> None:
        backend = flow.request.pretty_host in ctx.options.backend_hosts
        if backend and flow.request.method == "GET":
            flow.metadata["kept"] = True
            return
        flow.response = http.Response.make(403 if backend else 404)
        with open(ctx.options.refused, "a") as refused:
            refused.write(json.dumps({"method": flow.request.method, "url": flow.request.pretty_url, "backend": backend}) + "\n")

    def response(self, flow: http.HTTPFlow) -> None:
        if not flow.metadata.get("kept"):
            return
        kept = flow.copy()
        for name in SCRUBBED:
            kept.request.headers.pop(name, None)
            kept.response.headers.pop(name, None)
        self.writer.add(kept)

    def done(self) -> None:
        self.writer.fo.close()


addons = [Record()]
