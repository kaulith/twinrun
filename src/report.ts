import type { Recall, Selection } from "./selection.js";
import type { Crash } from "./device.js";
import type { Label } from "./hierarchy.js";
import type { Miss } from "./mock.js";

export interface Side {
  commit: string;
  misses: Request[];
  otherHostMisses: number;
  answeredLive: Miss[];
  crashes: Crash[];
}

export type BackendMode = "live" | "fixtures" | "spec" | "models" | "none";

const modes: Record<BackendMode, string> = {
  live: "Live: recorded from the backend on base, then replayed to both sides.",
  fixtures: "Fixtures: the committed HAR, replayed to both sides.",
  spec: "Spec: answers generated from the committed OpenAPI document by Prism, the same for both sides.",
  models: "Models: answers built from the app's Retrofit and Gson classes on head, the same for both sides.",
  none: "None: every backend request got 404.",
};

export type ScreenResult = { id: string; evidence: string } & ({ changed: false } | { changed: true; pixels: number; crop: string; labels: Label[] } | { changed: true; diverged: string });

export interface ComparedRun {
  backend: BackendMode;
  base: Side;
  head: Side;
  screens: ScreenResult[];
  skipped: { id: string; reason: string }[];
}

export interface InconclusiveRun {
  base: { commit: string };
  head: { commit: string };
  inconclusive: string;
}

export interface UnaffectedRun {
  base: { commit: string };
  head: { commit: string };
  unaffected: true;
}

export type RunResult = ComparedRun | InconclusiveRun | UnaffectedRun;

export const reasonLimit = 4096;
// GitHub rejects a comment over 65,536 characters; the rest is room for the sticky marker.
const commentLimit = 65_000;

export function renderReport(result: RunResult, imageUrl: (crop: string) => string): string {
  const lines = ["# twinrun", "", `Base \`${result.base.commit}\`, head \`${result.head.commit}\`.`];
  if ("inconclusive" in result) {
    lines.push("", "Inconclusive: nothing was compared. Reason:", "", "```", result.inconclusive.replace(/`/g, encodeURIComponent), "```");
    return `${lines.join("\n")}\n`;
  }
  if ("unaffected" in result) {
    lines.push("", "No screens affected: every changed file is docs, tests, CI or listed under `ignore`.");
    return `${lines.join("\n")}\n`;
  }
  const { base, head, screens } = result;
  for (const screen of screens) {
    if ("diverged" in screen) {
      lines.push("", `## ${screen.id}`, "", `Selected by ${code(screen.evidence)}.`, "", "Head diverged from the flow the agent froze on base:", "", "```", screen.diverged.replace(/`/g, encodeURIComponent), "```");
    } else if (screen.changed) {
      lines.push("", `## ${screen.id}`, "", `Selected by ${code(screen.evidence)}.`, "", `Pixel diff: ${screen.pixels} pixels changed. Base, head and diff:`, "", `![${screen.id}](${imageUrl(screen.crop)})`);
      if (screen.labels.length > 0) lines.push("", `In the changed box: ${screen.labels.map(({ text, side }) => `${code(text)}${side === "both" ? "" : ` (${side} only)`}`).join(", ")}.`);
    }
  }
  const unchanged = screens.filter((screen) => !screen.changed);
  if (unchanged.length > 0) lines.push("", "## Unchanged", "", ...unchanged.map((screen) => `- ${screen.id}: selected by ${code(screen.evidence)}`));
  if (result.skipped.length > 0) lines.push("", "## Skipped", "", ...result.skipped.map((screen) => `- ${screen.id}: ${code(screen.reason)}`));
  if (base.crashes.length + head.crashes.length > 0) {
    lines.push("", "## Crashes and ANRs", "", "Read from the device's event log, by side.", "");
    for (const [name, side] of [["base", base], ["head", head]] as const) {
      lines.push(`- ${name}: ${side.crashes.length}`, ...side.crashes.map(({ kind, summary }) => `  - ${kind} \`${summary.replace(/[`\r\n]/g, encodeURIComponent)}\``));
    }
  }
  lines.push("", "## Backend", "", modes[result.backend], "", "Requests nothing answered, by side.", "");
  for (const [name, side] of [["base", base], ["head", head]] as const) {
    lines.push(`- ${name}: ${side.misses.length} to the backend, ${side.otherHostMisses} to other hosts`, ...side.misses.map(request));
  }
  for (const [name, side] of [["base", base], ["head", head]] as const) {
    if (side.answeredLive.length > 0) lines.push("", `Answered live on ${name}, missing from the recording:`, "", ...side.answeredLive.map((miss) => request(miss).trimStart()));
  }
  return `${lines.join("\n")}\n`;
}

export function fitComment(report: string): string {
  if (report.length <= commentLimit) return report;
  const note = "\n\nCut to fit GitHub's comment limit; report.md in the twinrun-drive artifact holds the whole report.\n";
  const lines = report.split("\n");
  let end = 0;
  for (let i = 0, length = 0, fenced = false; length + note.length <= commentLimit; i++) {
    if (!fenced) end = i;
    length += lines[i].length + 1;
    if (lines[i] === "```") fenced = !fenced;
  }
  return `${lines.slice(0, end).join("\n")}${note}`;
}

type Request = Pick<Miss, "method" | "url">;

function request({ method, url }: Request): string {
  return `  - ${code(`${method} ${url.replace(/\s/g, encodeURIComponent)}`)}`;
}

function code(text: string): string {
  return `\`${text.replace(/[`|\n\r\t]/g, encodeURIComponent)}\``;
}

export function parseResult(source: string): RunResult {
  let value: unknown;
  try {
    value = JSON.parse(source);
  } catch {
    fail("", "expected JSON");
  }
  const { backend, base, head, screens, skipped, inconclusive, unaffected } = record(value, "");
  if (unaffected !== undefined) {
    if (unaffected !== true || screens !== undefined || inconclusive !== undefined) fail("", "expected unaffected true alone");
    return { base: { commit: commit(base, "base") }, head: { commit: commit(head, "head") }, unaffected };
  }
  if (inconclusive !== undefined) {
    if (typeof inconclusive !== "string" || inconclusive.length === 0 || inconclusive.length > reasonLimit) fail("inconclusive", `expected text of 1 to ${reasonLimit} characters`);
    if (screens !== undefined) fail("", "expected screens or inconclusive, not both");
    return { base: { commit: commit(base, "base") }, head: { commit: commit(head, "head") }, inconclusive };
  }
  if (typeof backend !== "string" || !(backend in modes)) fail("backend", `expected one of ${Object.keys(modes).join(", ")}`);
  return {
    backend: backend as BackendMode,
    base: side(base, "base"),
    head: side(head, "head"),
    screens: list(screens, "screens").map((item, i) => screen(item, `screens[${i}]`)),
    skipped: list(skipped, "skipped").map((item, i) => {
      const { id, reason } = record(item, `skipped[${i}]`);
      if (typeof id !== "string" || typeof reason !== "string") fail(`skipped[${i}]`, "expected an id and a reason");
      return { id, reason };
    }),
  };
}

function commit(value: unknown, at: string): string {
  const { commit } = record(value, at);
  if (typeof commit !== "string" || !/^[0-9a-f]{40}$/.test(commit)) fail(`${at}.commit`, "expected 40 hex digits");
  return commit;
}

function side(value: unknown, at: string): Side {
  const { misses, otherHostMisses, answeredLive, crashes } = record(value, at);
  if (typeof otherHostMisses !== "number" || !Number.isInteger(otherHostMisses) || otherHostMisses < 0) fail(`${at}.otherHostMisses`, "expected a whole number of at least 0");
  return {
    commit: commit(value, at),
    misses: list(misses, `${at}.misses`).map((item, i) => {
      const { method, url, ...rest } = record(item, `${at}.misses[${i}]`);
      if (typeof method !== "string" || typeof url !== "string" || Object.keys(rest).length > 0) fail(`${at}.misses[${i}]`, "expected a method and a url alone");
      return { method, url };
    }),
    otherHostMisses,
    answeredLive: requests(answeredLive, `${at}.answeredLive`),
    crashes: list(crashes, `${at}.crashes`).map((item, i) => {
      const { kind, summary } = record(item, `${at}.crashes[${i}]`);
      if ((kind !== "crash" && kind !== "anr") || typeof summary !== "string" || summary.length > 300) fail(`${at}.crashes[${i}]`, "expected kind crash or anr and a summary of at most 300 characters");
      return { kind, summary };
    }),
  };
}

function requests(value: unknown, at: string): Miss[] {
  return list(value, at).map((item, i) => {
    const { method, url, backend } = record(item, `${at}[${i}]`);
    if (typeof method !== "string" || typeof url !== "string" || typeof backend !== "boolean") fail(`${at}[${i}]`, "expected a method, a url and a backend flag");
    return { method, url, backend };
  });
}

function screen(value: unknown, at: string): ScreenResult {
  const { id, evidence, changed, pixels, crop, labels, diverged } = record(value, at);
  if (typeof id !== "string" || !/^[\w-]+$/.test(id)) fail(`${at}.id`, "expected only letters, digits, _ and -");
  if (typeof evidence !== "string") fail(`${at}.evidence`, "expected text");
  if (changed === false && pixels === undefined && crop === undefined && labels === undefined && diverged === undefined) return { id, evidence, changed };
  if (diverged !== undefined) {
    if (changed !== true || typeof diverged !== "string" || diverged.length === 0 || diverged.length > reasonLimit || pixels !== undefined || crop !== undefined || labels !== undefined) {
      fail(at, `expected changed true and diverged text of 1 to ${reasonLimit} characters alone`);
    }
    return { id, evidence, changed, diverged };
  }
  if (changed !== true || typeof pixels !== "number" || !Number.isInteger(pixels) || pixels < 1 || crop !== `crops/${id}.png`) {
    fail(at, `expected changed false alone, changed true with diverged, or changed true with whole pixels above 0 and crop crops/${id}.png`);
  }
  return {
    id,
    evidence,
    changed,
    pixels,
    crop,
    labels: list(labels, `${at}.labels`).map((item, i) => {
      const { text, side } = record(item, `${at}.labels[${i}]`);
      if (typeof text !== "string" || text.length > 100 || (side !== "both" && side !== "base" && side !== "head")) fail(`${at}.labels[${i}]`, "expected text of at most 100 characters and side both, base or head");
      return { text, side };
    }),
  };
}

function record(value: unknown, at: string): Record<string, unknown> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) fail(at, "expected an object");
  return value as Record<string, unknown>;
}

function list(value: unknown, at: string): unknown[] {
  if (!Array.isArray(value)) fail(at, "expected a list");
  return value;
}

function fail(at: string, problem: string): never {
  throw new Error(`result.json${at ? ` ${at}` : ""}: ${problem}`);
}

export function renderRecall(result: ComparedRun, picked: Selection, recall: Recall): string {
  const percent = (share: number | undefined) => (share === undefined ? "n/a" : `${Math.round(share * 100)}%`);
  const lines = ["# twinrun weekly recall", "", `Base \`${result.base.commit}\`, head \`${result.head.commit}\`: every configured screen driven on both.`, ""];
  if (recall.changed.length === 0) {
    lines.push("No screen changed, so recall is not measured this week.");
    return `${lines.join("\n")}\n`;
  }
  lines.push(`Selection recall: ${percent(recall.recall)}. Smoke set recall: ${percent(recall.smokeRecall)}.`, "", "| Screen | Selection would have picked it |", "| --- | --- |");
  for (const id of recall.changed) {
    const evidence = picked.screens.find((screen) => screen.id === id)?.evidence;
    lines.push(`| ${id} | ${evidence ? code(evidence) : "**missed**"} |`);
  }
  return `${lines.join("\n")}\n`;
}
