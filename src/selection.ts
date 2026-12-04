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
