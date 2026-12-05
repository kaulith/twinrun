import { readdir, readFile } from "node:fs/promises";
import { join } from "node:path";

export interface RegistryScreen {
  id: string;
  route: string;
  deepLinks: string[];
  entry: string;
  file: string;
}

export interface Container extends RegistryScreen {
  screens: string[];
}

export interface Registry {
  screens: RegistryScreen[];
  containers: Container[];
  navGraphs: { name: string; file: string }[];
  unresolved: string[];
}

interface Source {
  path: string;
  text: string;
  package: string;
  imports: string[];
}

interface Destination {
  id: string;
  route: string;
  deepLinks: string[];
  entry: string;
}

const sourceSets = /(^|\/)src\/main\/|(^|\/)src\/(commonMain|androidMain)\//;

export async function readSources(root: string): Promise<Map<string, string>> {
  const paths = (await readdir(root, { recursive: true })).filter(
    (path) => sourceSets.test(path) && !/(^|\/)build\//.test(path) && /\.(kt|java|xml)$/.test(path) && (!path.endsWith(".xml") || /\/res\/(?!values)|AndroidManifest\.xml$/.test(path)),
  );
  return new Map(await Promise.all(paths.map(async (path) => [path, await readFile(join(root, path), "utf8")] as const)));
}

export function buildRegistry(files: Map<string, string>): Registry {
  const sources = [...files].filter(([path]) => /\.(kt|java)$/.test(path)).map(([path, text]) => parseSource(path, text));
  const functions = new Map<string, Source>();
  const classes = new Map<string, Source>();
  for (const source of sources) {
    for (const [, name] of source.text.matchAll(/^(?:(?:internal|private|public)\s+)?fun\s+([A-Z]\w*)\s*\(/gm)) functions.set(`${source.package}.${name}`, source);
    for (const [, name] of source.text.matchAll(/\b(?:class|object|interface)\s+([A-Z]\w*)/g)) classes.set(`${source.package}.${name}`, source);
  }
  const unresolved: string[] = [];
  const graphs = new Map<string, { file: string; destinations: Destination[] }>();
  for (const source of sources) {
    for (const host of source.text.matchAll(/\bNavHost\s*\(/g)) {
      const name = [...source.text.slice(0, host.index).matchAll(/\bfun\s+(\w+)\s*\(/g)].at(-1)?.[1];
      if (!name) continue;
      const args = closing(source.text, host.index + host[0].length - 1);
      const body = source.text.indexOf("{", args);
      const lambda = source.text.slice(body + 1, closing(source.text, body));
      graphs.set(`${source.package}.${name}`, { file: source.path, destinations: destinations(lambda, source) });
    }
  }
  const screens: RegistryScreen[] = [];
  const containers: Container[] = [];
  for (const [, graph] of graphs) {
    for (const destination of graph.destinations) {
      const source = functions.get(destination.entry)!;
      const nested = [...graphs].find(([name, other]) => {
        const simpleName = name.split(".").at(-1)!;
        return other.file === source.path || (new RegExp(`\\b${simpleName}\\s*\\(`).test(source.text) && resolve(simpleName, source, functions) === name);
      });
      if (nested) containers.push({ ...destination, file: source.path, screens: nested[1].destinations.map((hosted) => hosted.id) });
      else screens.push({ ...destination, file: source.path });
    }
  }
  for (const [path, text] of files) {
    if (!path.includes("res/navigation/")) continue;
    for (const fragment of text.matchAll(/<(fragment|activity|dialog)\b([^>]*?)(\/>|>([\s\S]*?)<\/\1>)/g)) {
      const id = /android:id="@\+?id\/(\w+)"/.exec(fragment[2])?.[1];
      const entry = /android:name="([\w.$]+)"/.exec(fragment[2])?.[1];
      const file = entry && classes.get(entry)?.path;
      if (!id || !entry || !file) {
        unresolved.push(`${path}: <${fragment[1]}${fragment[2].slice(0, 80)}>`);
        continue;
      }
      screens.push({ id, route: id, deepLinks: [...(fragment[4] ?? "").matchAll(/app:uri="([^"]+)"/g)].map((match) => match[1]), entry, file });
    }
  }
  if (screens.length === 0 && containers.length === 0) {
    for (const [path, text] of files) {
      if (!path.endsWith("AndroidManifest.xml")) continue;
      for (const [, name] of text.matchAll(/<activity\b[^>]*?android:name="([\w.$]+)"/g)) {
        const entry = [...classes.keys()].find((fqn) => `.${fqn}`.endsWith(name.startsWith(".") ? name : `.${name}`));
        if (entry) screens.push({ id: snakeCase(entry.split(".").at(-1)!.replace(/Activity$/, "")), route: entry, deepLinks: [], entry, file: classes.get(entry)!.path });
        else unresolved.push(`${path}: activity ${name}`);
      }
    }
  }
  return { screens, containers, navGraphs: [...graphs].map(([name, graph]) => ({ name, file: graph.file })), unresolved };

  function destinations(lambda: string, source: Source): Destination[] {
    const found: Destination[] = [];
    for (const call of lambda.matchAll(/\bcomposable\s*(?:<\s*([\w.]+)\s*>)?\s*\(/g)) {
      const open = call.index + call[0].length - 1;
      const end = closing(lambda, open);
      const args = lambda.slice(open + 1, end);
      const afterArgs = lambda.slice(end + 1).match(/^\s*\{/);
      const content = afterArgs ? lambda.slice(end + 1 + afterArgs[0].length, closing(lambda, end + afterArgs[0].length)) : args;
      const route = call[1] ? resolveClass(call[1], source) : evaluate(routeArgument(args), source);
      const entry = [...content.matchAll(/(?<![.\w])([A-Z]\w*)\s*\(/g)].map((match) => resolve(match[1], source, functions)).find(Boolean);
      if (!route || !entry) {
        unresolved.push(`${source.path}: composable(${args.trim().split("\n")[0].slice(0, 80)})`);
        continue;
      }
      const deepLinks = [...args.matchAll(/\b(?:uriPattern|basePath)\s*=\s*("(?:[^"\\]|\\.)*")/g)].map((match) => evaluate(match[1], source)).filter((link): link is string => link !== undefined);
      found.push({ id: call[1] ? snakeCase(call[1].split(".").at(-1)!) : route.split(/[/?]/)[0], route, deepLinks, entry });
    }
    return found;
  }

  function resolveClass(name: string, source: Source): string | undefined {
    return [...candidates(name, source)].find((fqn) => classes.has(fqn));
  }

  function evaluate(expression: string | undefined, source: Source): string | undefined {
    const text = expression?.trim();
    if (!text) return undefined;
    if (/^"(?:[^"\\]|\\.)*"$/.test(text)) {
      let failed = false;
      const value = text.slice(1, -1).replace(/\$\{([^}]*)\}|\$(\w+)/g, (_, braced: string | undefined, bare: string | undefined) => {
        const part = evaluate(braced ?? bare, source);
        if (part === undefined) failed = true;
        return part ?? "";
      });
      return failed ? undefined : value;
    }
    const member = /^(?:([\w.]+)\.)?(\w+)$/.exec(text);
    if (!member) return undefined;
    const [, owner, property] = member;
    if (!owner) {
      return sources.map((other) => new RegExp(`\\bconst\\s+val\\s+${property}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`).exec(other.text)?.[1]).map((literal) => literal && evaluate(literal, source)).find(Boolean);
    }
    const objectName = owner.split(".").at(-1)!;
    for (const other of sources) {
      const declaration = new RegExp(`\\bobject\\s+${objectName}\\b\\s*(?::\\s*[\\w.]+\\s*\\()?`).exec(other.text);
      if (!declaration) continue;
      const start = declaration.index + declaration[0].length;
      if (declaration[0].endsWith("(")) {
        const args = splitArguments(other.text.slice(start, closing(other.text, start - 1)));
        const named = args.find((arg) => new RegExp(`^${property}\\s*=`).test(arg));
        const value = named ? named.replace(/^\w+\s*=/, "") : args.find((arg) => !/^\w+\s*=/.test(arg));
        if (value !== undefined) return evaluate(value, other);
      }
      const body = other.text.slice(start).match(new RegExp(`^[^{]*\\{[\\s\\S]*?\\bval\\s+${property}\\s*=\\s*("(?:[^"\\\\]|\\\\.)*")`));
      if (body) return evaluate(body[1], other);
    }
    return undefined;
  }
}

function routeArgument(args: string): string | undefined {
  const parts = splitArguments(args);
  return parts.find((arg) => /^route\s*=/.test(arg))?.replace(/^route\s*=/, "") ?? parts.find((arg) => !/^\w+\s*=/.test(arg));
}

function parseSource(path: string, text: string): Source {
  return {
    path,
    text,
    package: /^\s*package\s+([\w.]+)/m.exec(text)?.[1] ?? "",
    imports: [...text.matchAll(/^\s*import\s+([\w.*]+)/gm)].map((match) => match[1]),
  };
}

function candidates(name: string, source: Source): Set<string> {
  const imported = source.imports.find((path) => path.endsWith(`.${name}`));
  return new Set([...(imported ? [imported] : []), `${source.package}.${name}`, ...source.imports.filter((path) => path.endsWith(".*")).map((path) => `${path.slice(0, -1)}${name}`)]);
}

function resolve(name: string, source: Source, functions: Map<string, Source>): string | undefined {
  return [...candidates(name, source)].find((fqn) => functions.has(fqn));
}

function snakeCase(name: string): string {
  return name.replace(/([a-z0-9])([A-Z])/g, "$1_$2").toLowerCase();
}

function splitArguments(args: string): string[] {
  const parts: string[] = [];
  let start = 0;
  for (let i = 0; i < args.length; i++) {
    const skipped = skipLiteral(args, i);
    if (skipped !== i) {
      i = skipped - 1;
    } else if ("([{".includes(args[i])) {
      i = closing(args, i);
    } else if (args[i] === ",") {
      parts.push(args.slice(start, i).trim());
      start = i + 1;
    }
  }
  parts.push(args.slice(start).trim());
  return parts.filter(Boolean);
}

function closing(text: string, open: number): number {
  let depth = 0;
  for (let i = open; i < text.length; i++) {
    const skipped = skipLiteral(text, i);
    if (skipped !== i) {
      i = skipped - 1;
    } else if ("([{".includes(text[i])) {
      depth++;
    } else if (")]}".includes(text[i]) && --depth === 0) {
      return i;
    }
  }
  return text.length;
}

function skipLiteral(text: string, i: number): number {
  if (text.startsWith("//", i)) return text.indexOf("\n", i) === -1 ? text.length : text.indexOf("\n", i);
  if (text.startsWith("/*", i)) return text.includes("*/", i + 2) ? text.indexOf("*/", i + 2) + 2 : text.length;
  if (text[i] === "'") return i + (/^'(?:\\.|[^\\'])+'/.exec(text.slice(i))?.[0].length ?? 1);
  if (text[i] !== '"') return i;
  const raw = text.startsWith('"""', i);
  const quote = raw ? '"""' : '"';
  for (let j = i + quote.length; j < text.length; j++) {
    if (!raw && text[j] === "\\") j++;
    else if (text.startsWith("${", j)) j = closing(text, j + 1);
    else if (text.startsWith(quote, j)) return j + quote.length;
  }
  return text.length;
}
