"""Replay a recording; a declared backend GET it lacks goes upstream once and is pinned.

Load before remap.py: the key is taken from the URL the app asked for, before remap rewrites it.
"""

import json
from collections.abc import Sequence

from mitmproxy import ctx, http, io


class Live:
    def __init__(self) -> None:
        self.recordings: dict[tuple[str, str, bytes], list[http.Response]] = {}

    def load(self, loader) -> None:
        loader.add_option("recording", str, "", "flows to replay")
        loader.add_option("backend_hosts", Sequence[str], [], "hosts the app's own backend serves")
        loader.add_option("misses", str, "misses.jsonl", "JSONL, one line per unmatched request")
        loader.add_option("answered_live", str, "live.jsonl", "JSONL, one line per request answered upstream and pinned")

    def configure(self, updated: set[str]) -> None:
        if "recording" in updated:
            self.recordings = {}
            for flow in io.read_flows_from_paths([ctx.options.recording] if ctx.options.recording else []):
                self.recordings.setdefault(key(flow.request), []).append(flow.response)

    def request(self, flow: http.HTTPFlow) -> None:
        recorded = self.recordings.get(key(flow.request))
        if recorded:
            flow.response = (recorded.pop(0) if len(recorded) > 1 else recorded[0]).copy()
            return
        backend = flow.request.pretty_host in ctx.options.backend_hosts
        if backend and flow.request.method == "GET":
            flow.metadata["pin"] = key(flow.request)
            return
        flow.response = http.Response.make(404)
        log(ctx.options.misses, {"method": flow.request.method, "url": flow.request.pretty_url, "backend": backend})

    def response(self, flow: http.HTTPFlow) -> None:
        pin = flow.metadata.pop("pin", None)
        if pin is None:
            return
        self.recordings[pin] = [flow.response.copy()]
        log(ctx.options.answered_live, {"method": pin[0], "url": pin[1], "status": flow.response.status_code})


def key(request: http.Request) -> tuple[str, str, bytes]:
    return request.method, request.pretty_url, request.get_content(strict=False) or b""


def log(path: str, line: dict) -> None:
    with open(path, "a") as out:
        out.write(json.dumps(line) + "\n")


addons = [Live()]
