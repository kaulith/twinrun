import { basename } from "node:path";
import type { Registry } from "./registry.js";

export type FileKind = "ignored" | "global" | "resource" | "code";

export interface ChangedFile {
  path: string;
  kind: FileKind;
}

const ignoredByDefault = ["**/*.md", "LICENSE", "docs/**", ".github/workflows/**", "**/src/test/**", "**/src/*Test/**"];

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
