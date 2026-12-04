import json
import re
from collections.abc import Sequence

from mitmproxy import ctx, http


class Models:
    def load(self, loader) -> None:
        loader.add_option("models", str, "models.json", "Models.java output")
        loader.add_option("backend_hosts", Sequence[str], [], "hosts the app's own backend serves")
        loader.add_option("misses", str, "misses.jsonl", "JSONL file, one line per unmatched request")

    def configure(self, updated: set[str]) -> None:
        if "models" in updated:
            self.routes = []
            for entry in json.load(open(ctx.options.models)):
                pattern = re.compile("/" + re.sub(r"\\\{[^}]+\\\}", "[^/]+", re.escape(entry["path"])) + "$")
                self.routes.append((entry["method"], pattern, json.dumps(entry["body"])))

    def request(self, flow: http.HTTPFlow) -> None:
        if flow.request.pretty_host == "twinrun-stop.invalid":
            flow.response = http.Response.make(204)
            ctx.master.shutdown()
            return
        backend = flow.request.pretty_host in ctx.options.backend_hosts
        path = flow.request.path.split("?")[0]
        body = next((b for method, pattern, b in self.routes if backend and method == flow.request.method and pattern.search(path)), None)
        if body is not None:
            flow.response = http.Response.make(200, body, {"content-type": "application/json"})
            return
        flow.response = http.Response.make(404)
        with open(ctx.options.misses, "a") as out:
            out.write(json.dumps({"method": flow.request.method, "url": flow.request.pretty_url, "backend": backend}) + "\n")


addons = [Models()]
