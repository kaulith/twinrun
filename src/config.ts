import { parse } from "yaml";

export interface Identity {
  text?: string;
  id?: string;
  selected?: boolean;
}

export type ReachableScreen = { id: string; identity: Identity; stateOf?: string } & ({ deepLink: string } | { flow: string });

export type Screen = ReachableScreen | { id: string; identity: Identity; stateOf?: string; goal: string };

export interface Config {
  app: { id: string };
  build: { command: string; app: string; classes?: string[] };
  backend: { hosts: string[]; signInRequests: string[] } & ({ har?: string } | { spec: string });
  ignore: string[];
  signIn?: string;
  screens: Screen[];
  smoke: string[];
  ai?: { endpoint: string; model: string };
  caps: { screens: number; agentSteps: number; timeoutMinutes: number };
}

export const localModelEndpoint = "http://127.0.0.1:11434/v1";

export type Platform = "android" | "ios";

const iosFields = ["app", "build", "signIn", "screens", "smoke", "ignore"];

export function parseConfig(source: string, platform: Platform = "android"): Config {
  const root = mapping(parse(source), "", ["app", "build", "backend", "signIn", "screens", "smoke", "ai", "caps", "ignore", "ios"]);
  const android = parseSide(root, "apk");
  if (platform === "android") return android;
  const ios = mapping(root.ios, "ios", iosFields);
  // backend, caps and ai are shared and already read for Android, so what fails here is an ios field
  let config: Config;
  try {
    config = parseSide({ ...root, ...Object.fromEntries(iosFields.map((field) => [field, ios[field]])) }, "app");
  } catch (error) {
    throw new Error(`ios.${(error as Error).message}`);
  }
  const goal = config.screens.findIndex((s) => "goal" in s);
  if (goal >= 0) fail(`ios.screens[${goal}].goal`, "the agent explores on Android only");
  return config;
}

function parseSide(root: Record<string, unknown>, appKey: "apk" | "app"): Config {
  const app = mapping(root.app, "app", ["id"]);
  const build = mapping(root.build, "build", ["command", appKey, ...(appKey === "apk" ? ["classes"] : [])]);
  const backend = mapping(root.backend, "backend", ["hosts", "har", "spec", "signInRequests"]);
  if (backend.har !== undefined && backend.spec !== undefined) fail("backend", "needs at most one of har and spec");
  const caps = mapping(root.caps ?? {}, "caps", ["screens", "agentSteps", "timeoutMinutes"]);
  const screens = list(root.screens, "screens").map((value, i) => screen(value, `screens[${i}]`));
  const duplicate = screens.findIndex((s, i) => screens.findIndex((other) => other.id === s.id) !== i);
  if (duplicate >= 0) fail(`screens[${duplicate}].id`, `${screens[duplicate].id} is already used`);
  const hosts = list(backend.hosts, "backend.hosts").map((host, i) => nonEmpty(host, `backend.hosts[${i}]`));
  const signInRequests = backend.signInRequests === undefined ? [] : list(backend.signInRequests, "backend.signInRequests").map((url, i) => {
    const at = `backend.signInRequests[${i}]`;
    const parsed = URL.parse(nonEmpty(url, at));
    if (!parsed || !/^https?:$/.test(parsed.protocol) || parsed.search || parsed.hash) fail(at, "must be an http or https URL with no query or fragment");
    if (!hosts.includes(parsed.hostname)) fail(at, `host ${parsed.hostname} is not in backend.hosts`);
    return url as string;
  });
  const screenCap = count(caps.screens ?? 8, "caps.screens");
  const smoke = root.smoke === undefined ? screens.slice(0, screenCap).map((s) => s.id) : list(root.smoke, "smoke").map((id, i) => {
    if (!screens.some((s) => s.id === id)) fail(`smoke[${i}]`, `${String(id)} is not a screen id`);
    return id as string;
  });
  const ai = root.ai === undefined ? undefined : mapping(root.ai ?? {}, "ai", ["endpoint", "model"]);
  if (ai?.endpoint !== undefined && ai.model === undefined) fail("ai.model", "is needed with ai.endpoint");
  const goal = screens.findIndex((s) => "goal" in s);
  if (goal >= 0 && ai?.endpoint === undefined) fail(`screens[${goal}].goal`, "needs ai.endpoint, a model that explores toward it; the free model in the job cannot (S9)");
  return {
    app: { id: nonEmpty(app.id, "app.id") },
    build: {
      command: nonEmpty(build.command, "build.command"),
      app: nonEmpty(build[appKey], `build.${appKey}`),
      ...(build.classes === undefined ? {} : { classes: list(build.classes, "build.classes").map((path, i) => nonEmpty(path, `build.classes[${i}]`)) }),
    },
    backend: {
      hosts,
      ...(backend.har === undefined ? {} : { har: nonEmpty(backend.har, "backend.har") }),
      ...(backend.spec === undefined ? {} : { spec: nonEmpty(backend.spec, "backend.spec") }),
      signInRequests,
    },
    ignore: root.ignore === undefined ? [] : list(root.ignore, "ignore").map((path, i) => nonEmpty(path, `ignore[${i}]`)),
    ...(root.signIn === undefined ? {} : { signIn: nonEmpty(root.signIn, "signIn") }),
    screens,
    smoke,
    ...(ai === undefined
      ? {}
      : { ai: { endpoint: ai.endpoint === undefined ? localModelEndpoint : nonEmpty(ai.endpoint, "ai.endpoint"), model: ai.model === undefined ? "granite4:micro" : nonEmpty(ai.model, "ai.model") } }),
    caps: {
      screens: screenCap,
      agentSteps: count(caps.agentSteps ?? 40, "caps.agentSteps"),
      timeoutMinutes: count(caps.timeoutMinutes ?? 20, "caps.timeoutMinutes"),
    },
  };
}

function screen(value: unknown, at: string): Screen {
  const fields = mapping(value, at, ["id", "stateOf", "deepLink", "flow", "goal", "identity"]);
  if ([fields.deepLink, fields.flow, fields.goal].filter((way) => way !== undefined).length !== 1) fail(at, "needs exactly one of deepLink, flow and goal");
  const identity = mapping(fields.identity, `${at}.identity`, ["text", "id", "selected"]);
  if ((identity.text === undefined) === (identity.id === undefined)) fail(`${at}.identity`, "needs exactly one of text and id");
  const id = nonEmpty(fields.id, `${at}.id`);
  if (!/^[\w-]+$/.test(id)) fail(`${at}.id`, "must hold only letters, digits, _ and -, since it names files");
  return {
    id,
    ...(fields.stateOf === undefined ? {} : { stateOf: nonEmpty(fields.stateOf, `${at}.stateOf`) }),
    ...(fields.deepLink !== undefined
      ? { deepLink: nonEmpty(fields.deepLink, `${at}.deepLink`) }
      : fields.flow !== undefined
        ? { flow: nonEmpty(fields.flow, `${at}.flow`) }
        : { goal: nonEmpty(fields.goal, `${at}.goal`) }),
    identity: {
      ...(identity.id === undefined
        ? { text: nonEmpty(identity.text, `${at}.identity.text`) }
        : { id: nonEmpty(identity.id, `${at}.identity.id`) }),
      ...(identity.selected === undefined ? {} : { selected: flag(identity.selected, `${at}.identity.selected`) }),
    },
  };
}

function mapping(value: unknown, at: string, keys: string[]): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(at, "must be a mapping");
  const unknown = Object.keys(value).find((key) => !keys.includes(key));
  if (unknown !== undefined) fail(at ? `${at}.${unknown}` : unknown, "unknown field");
  return value as Record<string, unknown>;
}

function list(value: unknown, at: string): unknown[] {
  if (!Array.isArray(value) || value.length === 0) fail(at, "must be a non-empty list");
  return value;
}

function nonEmpty(value: unknown, at: string): string {
  if (typeof value !== "string" || value === "") fail(at, "must be a non-empty string");
  return value;
}

function count(value: unknown, at: string): number {
  if (!Number.isInteger(value) || (value as number) < 1) fail(at, "must be a whole number above 0");
  return value as number;
}

function flag(value: unknown, at: string): boolean {
  if (typeof value !== "boolean") fail(at, "must be true or false");
  return value;
}

function fail(at: string, problem: string): never {
  throw new Error(`${at || "config"}: ${problem}`);
}
