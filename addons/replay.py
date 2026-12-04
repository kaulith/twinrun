import json
import re
from collections.abc import Sequence

from mitmproxy import ctx, http, io


SCENARIOS = ("default", "empty", "long-text", "error")
CONTROL_HOST = "twinrun.invalid"
PRISM_ERROR = "stoplight.io/prism/errors#"
DATE = re.compile(r"\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}")


class Replay:
    def __init__(self) -> None:
        self.recordings: dict[tuple[str, str, bytes], list[http.Response]] = {}
        self.scenario = "default"
        self.models: list[tuple[str, re.Pattern[str], str]] = []

    def load(self, loader) -> None:
        loader.add_option("har", str, "", "HAR file to replay")
        loader.add_option("backend_hosts", Sequence[str], [], "hosts the app's own backend serves")
        loader.add_option("sign_in_requests", Sequence[str], [], "URLs without query that keep their recorded answers in every scenario")
        loader.add_option("misses", str, "misses.jsonl", "JSONL file, one line per unmatched request")
        loader.add_option("live", bool, False, "send a backend GET the recording lacks upstream once and pin its answer")
        loader.add_option("answered_live", str, "live.jsonl", "JSONL file, one line per request answered upstream")
        loader.add_option("models", str, "", "JSON list of {method, path, body} built from the app's classes")
        loader.add_option("spec_server", str, "", "URL of a mock server generating backend answers from an OpenAPI document")
        loader.add_option("spec_base_paths", Sequence[str], [], "path prefixes of the document's servers, cut before forwarding")

    def configure(self, updated: set[str]) -> None:
        if "har" in updated:
            self.recordings = {}
            for flow in io.read_flows_from_paths([ctx.options.har] if ctx.options.har else []):
                self.recordings.setdefault(key(flow.request), []).append(flow.response)
        if "models" in updated and ctx.options.models:
            with open(ctx.options.models) as source:
                self.models = [(entry["method"], template(entry["path"]), json.dumps(entry["body"])) for entry in json.load(source)]

    def request(self, flow: http.HTTPFlow) -> None:
        if flow.request.pretty_host == CONTROL_HOST:
            name = flow.request.path.removeprefix("/scenario/")
            if name in SCENARIOS:
                self.scenario = name
            flow.response = http.Response.make(204 if name in SCENARIOS else 400)
            return
        recorded = self.recordings.get(key(flow.request))
        if recorded:
            response = (recorded.pop(0) if len(recorded) > 1 else recorded[0]).copy()
            derived = flow.request.pretty_host in ctx.options.backend_hosts and flow.request.pretty_url.split("?")[0] not in ctx.options.sign_in_requests
            flow.response = derive(response, self.scenario) if derived else response
            return
        backend = flow.request.pretty_host in ctx.options.backend_hosts
        path = flow.request.path.split("?")[0]
        model = next((body for method, pattern, body in self.models if backend and method == flow.request.method and pattern.search(path)), None)
        if model is not None:
            flow.response = http.Response.make(200, model, {"content-type": "application/json"})
            return
        if ctx.options.spec_server and backend:
            flow.metadata["spec"] = flow.request.pretty_url
            path = flow.request.path
            prefix = max((base for base in ctx.options.spec_base_paths if re.match(re.escape(base) + r"(/|\?|$)", path)), key=len, default="")
            flow.request.http_version = "HTTP/1.1"
            flow.request.authority = ""
            flow.request.url = ctx.options.spec_server + path[len(prefix):]
            flow.request.headers["host"] = f"{flow.request.host}:{flow.request.port}"
            return
        if ctx.options.live and backend and flow.request.method == "GET":
            flow.metadata["pin"] = key(flow.request)
            return
        flow.response = http.Response.make(404)
        log(ctx.options.misses, {"method": flow.request.method, "url": flow.request.pretty_url, "backend": backend})

    def response(self, flow: http.HTTPFlow) -> None:
        url = flow.metadata.pop("spec", None)
        if url is not None and PRISM_ERROR in (flow.response.get_text(strict=False) or ""):
            log(ctx.options.misses, {"method": flow.request.method, "url": url, "backend": True})
        pin = flow.metadata.pop("pin", None)
        if pin is not None:
            self.recordings[pin] = [flow.response.copy()]
            log(ctx.options.answered_live, {"method": pin[0], "url": pin[1], "backend": True})


def derive(response: http.Response, scenario: str) -> http.Response:
    if scenario == "error":
        return http.Response.make(500)
    if scenario == "default":
        return response
    try:
        body = json.loads(response.get_text(strict=False) or "")
    except ValueError:
        return response
    response.set_text(json.dumps(empty(body) if scenario == "empty" else stretch(body)))
    return response


def empty(value):
    if isinstance(value, list):
        return []
    if isinstance(value, dict):
        return {name: empty(item) for name, item in value.items()}
    return value


def stretch(value):
    if isinstance(value, list):
        return [stretch(item) for item in value]
    if isinstance(value, dict):
        return {name: stretch(item) for name, item in value.items()}
    if isinstance(value, str) and " " in value.strip() and not DATE.match(value) and "://" not in value:
        return " ".join([value] * 5)
    return value


def log(path: str, line: dict) -> None:
    with open(path, "a") as out:
        out.write(json.dumps(line) + "\n")


def template(path: str) -> re.Pattern[str]:
    return re.compile("/" + re.sub(r"\\\{[^}]+\\\}", "[^/]+", re.escape(path)) + "$")


def key(request: http.Request) -> tuple[str, str, bytes]:
    return request.method, request.pretty_url, request.get_content(strict=False) or b""


addons = [Replay()]
