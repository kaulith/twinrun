import { existsSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import type { Adjudicator, Ranking } from "./adjudicate.js";
import type { Analyzer } from "./analyzer.js";
import type { Config } from "./config.js";
import { buildRegistry, readSources, type Registry } from "./registry.js";

export type FileKind = "ignored" | "global" | "resource" | "code";

export interface ChangedFile {
  path: string;
  kind: FileKind;
}

const ignoredByDefault = ["**/*.md", "LICENSE", "docs/**", ".github/workflows/**", ".github/twinrun.yml", ".github/twinrun/**", "**/src/test/**", "**/src/*Test/**"];

const globalPaths = [
  "**/*.gradle",
  "**/*.gradle.kts",
  "**/gradle.properties",
  "gradle/**",
  "**/AndroidManifest.xml",
  "**/res/values*/themes.xml",
  "**/res/values*/styles.xml",
  "**/ui/theme/**",
];

export function classify(paths: string[], ignore: string[]): ChangedFile[] {
  const ignored = [...ignoredByDefault, ...ignore].map(glob);
  const global = globalPaths.map(glob);
  const kind = (path: string): FileKind => {
    if (ignored.some((pattern) => pattern.test(path))) return "ignored";
    if (global.some((pattern) => pattern.test(path))) return "global";
    if (/(^|\/)res\//.test(path)) return "resource";
    return /\.(kt|java)$/.test(path) ? "code" : "global";
  };
  return paths.map((path) => ({ path, kind: kind(path) }));
}

const wildcards: Record<string, string> = { "**/": "(?:.*/)?", "/**": "/.*", "**": ".*", "*": "[^/]*", "?": "[^/]" };

function glob(pattern: string): RegExp {
  const source = pattern
    .split(/(\*\*\/|\/\*\*$|\*\*|\*|\?)/)
    .map((part) => wildcards[part] ?? part.replace(/[.+^${}()|[\]\\]/g, "\\$&"))
    .join("");
  return new RegExp(`^${source}$`);
}

export interface ReachedScreen {
  id: string;
  hop: number;
  chain: string[];
}

const maxHops = 2;

export function fileKey(path: string, source: string): string {
  return `${/^\s*package\s+([\w.]+)/m.exec(source)?.[1] ?? ""}/${basename(path)}`;
}

export function reachedScreens(classGraph: string, changed: string[], registry: Registry): ReachedScreen[] {
  const fileOf = new Map<string, string>();
  const rows = classGraph.split("\n").filter(Boolean).map((line) => line.split("\t"));
  for (const [kind, name, packageName, source] of rows) if (kind === "class") fileOf.set(name, `${packageName}/${source}`);
  for (const [name] of fileOf) fileOf.set(name, fileOf.get(name.split("$")[0]) ?? fileOf.get(name)!);
  const users = new Map<string, Set<string>>();
  const supertypes = new Map<string, Set<string>>();
  for (const [kind, from, to] of rows) {
    const [a, b] = [fileOf.get(from), fileOf.get(to)];
    if (kind === "class" || !a || !b || a === b) continue;
    if (kind === "dep") users.set(b, (users.get(b) ?? new Set()).add(a));
    else supertypes.set(a, (supertypes.get(a) ?? new Set()).add(b));
  }
  const key = (entry: string, file: string) => `${entry.split(".").slice(0, -1).join(".")}/${basename(file)}`;
  const sinks = new Set(registry.navGraphs.map((graph) => key(graph.name, graph.file)));
  const hop = new Map(changed.filter((file) => [...fileOf.values()].includes(file)).map((file) => [file, 0]));
  const parent = new Map<string, string>();
  let frontier = [...hop.keys()];
  for (let depth = 1; depth <= maxHops; depth++) {
    for (const node of frontier) {
      for (const supertype of supertypes.get(node) ?? []) {
        if (hop.has(supertype)) continue;
        hop.set(supertype, depth - 1);
        parent.set(supertype, node);
        frontier.push(supertype);
      }
    }
    const next: string[] = [];
    for (const node of frontier.filter((file) => !sinks.has(file))) {
      for (const user of users.get(node) ?? []) {
        if (hop.has(user)) continue;
        hop.set(user, depth);
        parent.set(user, node);
        next.push(user);
      }
    }
    frontier = next;
  }
  const chain = (file: string): string[] => [file.split("/").at(-1)!, ...(parent.has(file) ? chain(parent.get(file)!) : [])];
  const reached = new Map<string, ReachedScreen>();
  const shows = [...registry.screens.map((screen) => ({ ...screen, screens: [screen.id] })), ...registry.containers];
  for (const screen of shows) {
    const file = key(screen.entry, screen.file);
    if (!hop.has(file)) continue;
    for (const id of screen.screens) {
      if ((reached.get(id)?.hop ?? Infinity) > hop.get(file)!) reached.set(id, { id, hop: hop.get(file)!, chain: chain(file) });
    }
  }
  return [...reached.values()].sort((a, b) => a.hop - b.hop);
}

export interface Selection {
  screens: { id: string; evidence: string }[];
  skipped: { id: string; reason: string }[];
}

export interface SelectionInput {
  files: ChangedFile[];
  reached: ReachedScreen[] | undefined;
  ranking?: Ranking;
  config: Config;
  all: boolean;
}

function graphOrder(reached: ReachedScreen[], config: Config): ReachedScreen[] {
  const order = config.screens.map((screen) => screen.id);
  return reached
    .flatMap((screen) => config.screens.filter(({ id, stateOf }) => (stateOf ?? id) === screen.id).map(({ id }) => ({ ...screen, id })))
    .sort((a, b) => a.hop - b.hop || order.indexOf(a.id) - order.indexOf(b.id));
}

export function pickScreens({ files, reached, ranking, config, all }: SelectionInput): Selection {
  const order = config.screens.map((screen) => screen.id);
  if (all) return { screens: order.map((id) => ({ id, evidence: "label twinrun: all" })), skipped: [] };
  if (!reached) return { screens: order.map((id) => ({ id, evidence: "every screen: build.classes is not set" })), skipped: [] };
  const graphCandidates = graphOrder(reached, config).map((screen) => ({ id: screen.id, evidence: `${screen.chain.join(" <- ")}, hop ${screen.hop}` }));
  let candidates = ranking
    ? ranking.ids.map((id, i) => ({ id, evidence: `${graphCandidates.find((c) => c.id === id)!.evidence}, ranked ${i + 1} by ${ranking.model}` }))
    : graphCandidates;
  const global = files.find((file) => file.kind === "global");
  if (global || candidates.length === 0) {
    const sources = files.filter((file) => file.kind !== "ignored").map((file) => file.path);
    const evidence = global ? `smoke set: global change ${global.path}` : `smoke set: no screen reached from ${sources.join(", ")}`;
    candidates = [...config.smoke.map((id) => ({ id, evidence })), ...candidates.filter((candidate) => !config.smoke.includes(candidate.id))];
  }
  const cap = config.caps.screens;
  return {
    screens: candidates.slice(0, cap),
    skipped: [
      ...candidates.slice(cap).map(({ id, evidence }) => ({ id, reason: `over the cap of ${cap}: ${evidence}` })),
      ...reached.filter((screen) => !config.screens.some(({ id, stateOf }) => (stateOf ?? id) === screen.id)).map(({ id }) => ({ id, reason: "reached, but not a screen in .github/twinrun.yml" })),
    ],
  };
}

export async function selectScreens(
  root: string,
  files: ChangedFile[],
  config: Config,
  analyzer: Analyzer,
  diff: (path: string) => Promise<string>,
  all: boolean,
  adjudicator?: Adjudicator,
): Promise<Selection> {
  const changed = files.filter((file) => (file.kind === "code" || file.kind === "resource") && existsSync(join(root, file.path)));
  if (all || !config.build.classes || changed.length === 0) return pickScreens({ files, reached: config.build.classes ? [] : undefined, config, all });
  const sources = await readSources(root);
  const keys = new Set<string>();
  for (const file of changed.filter((file) => file.kind === "resource")) {
    if (/\/values[^/]*\/[^/]+\.xml$/.test(file.path)) for (const match of (await diff(file.path)).matchAll(/^[+-].*\bname="(\w+)"/gm)) keys.add(match[1]);
    else keys.add(basename(file.path).split(".")[0]);
  }
  const resourceFiles = [...sources].filter(([path]) => /\/res\/(?!values|navigation\/)[^/]+\/[^/]+\.xml$/.test(path));
  for (let size = 0; keys.size > size; ) {
    size = keys.size;
    const reference = new RegExp(`@(?!\\+?id/)\\w+/(${[...keys].join("|")})\\b`);
    for (const [path, text] of resourceFiles) if (reference.test(text)) keys.add(basename(path).split(".")[0]);
  }
  const resourceUsers = keys.size === 0 ? [] : [...sources].filter(([path, text]) => /\.(kt|java)$/.test(path) && new RegExp(`\\bR\\.\\w+\\.(${[...keys].join("|")})\\b`).test(text));
  const starts = [
    ...(await Promise.all(changed.filter((file) => file.kind === "code").map(async (file) => fileKey(file.path, await readFile(join(root, file.path), "utf8"))))),
    ...resourceUsers.map(([path, text]) => fileKey(path, text)),
  ];
  const classGraph = await analyzer.classGraph(config.build.classes.map((directory) => join(root, directory)));
  const reached = reachedScreens(classGraph, starts, buildRegistry(sources));
  const candidates = graphOrder(reached, config);
  if (!adjudicator || candidates.length < 2) return pickScreens({ files, reached, config, all });
  const changes = (await Promise.all(files.map((file) => diff(file.path)))).join("");
  const ranking = await adjudicator.rank(changes, candidates.map((screen) => ({ id: screen.id, chain: screen.chain.join(" <- ") })));
  return pickScreens({ files, reached, ranking, config, all });
}

export function parseSelection(source: string, config: Config): Selection {
  const fail = (problem: string): never => {
    throw new Error(`selection.json: ${problem}`);
  };
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    fail("expected JSON");
  }
  const { screens, skipped } = (typeof value === "object" && value !== null ? value : {}) as Record<string, unknown>;
  const entries = (list: unknown, field: "evidence" | "reason") => {
    if (!Array.isArray(list)) fail(`expected a list of screens and ${field}`);
    return (list as unknown[]).map((item) => {
      const { id, [field]: text } = (typeof item === "object" && item !== null ? item : {}) as Record<string, unknown>;
      if (typeof id !== "string" || !/^[\w-]+$/.test(id) || typeof text !== "string" || text.length > 1024) fail(`expected each entry to have an id and a ${field} of at most 1024 characters`);
      return { id: id as string, text: text as string };
    });
  };
  const selected = entries(screens, "evidence");
  const unknown = selected.find(({ id }) => !config.screens.some((screen) => screen.id === id));
  if (unknown) fail(`screen ${unknown.id} is not in .github/twinrun.yml`);
  if (selected.length === 0) fail("expected at least one screen");
  return { screens: selected.map(({ id, text }) => ({ id, evidence: text })), skipped: entries(skipped, "reason").map(({ id, text }) => ({ id, reason: text })) };
}

export interface Recall {
  changed: string[];
  missed: string[];
  recall: number | undefined;
  smokeRecall: number | undefined;
}

export function measureRecall(changed: string[], picked: Selection, smoke: string[]): Recall {
  const share = (ids: string[]) => (changed.length === 0 ? undefined : changed.filter((id) => ids.includes(id)).length / changed.length);
  const pickedIds = picked.screens.map((screen) => screen.id);
  return { changed, missed: changed.filter((id) => !pickedIds.includes(id)), recall: share(pickedIds), smokeRecall: share(smoke) };
}
