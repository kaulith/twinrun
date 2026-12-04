import type { Region } from "./compare.js";

export interface Label {
  text: string;
  side: "both" | "base" | "head";
}

const labelLimit = 20;
const textLimit = 100;

export function regionLabels(base: string, head: string, region: Region): Label[] {
  const before = textsIn(base, region);
  const after = textsIn(head, region);
  return [...new Set([...before, ...after])]
    .map((text): Label => ({ text, side: !after.has(text) ? "base" : !before.has(text) ? "head" : "both" }))
    .slice(0, labelLimit);
}

function textsIn(hierarchy: string, { x, y, width, height }: Region): Set<string> {
  const texts = new Set<string>();
  for (const [node] of hierarchy.matchAll(/<node\b[^>]*>/g)) {
    const attribute = (name: string) => decode(new RegExp(`\\s${name}="([^"]*)"`).exec(node)?.[1] ?? "");
    const bounds = /^\[(\d+),(\d+)\]\[(\d+),(\d+)\]$/.exec(attribute("bounds"));
    const text = (attribute("text") || attribute("content-desc")).trim().slice(0, textLimit);
    if (!bounds || !text) continue;
    const [left, top, right, bottom] = bounds.slice(1).map(Number);
    const [centreX, centreY] = [(left + right) / 2, (top + bottom) / 2];
    if (centreX >= x && centreX < x + width && centreY >= y && centreY < y + height) texts.add(text);
  }
  return texts;
}

function decode(value: string): string {
  return value
    .replace(/&#(\d+);/g, (_, code) => String.fromCodePoint(Number(code)))
    .replace(/&#x([0-9a-f]+);/gi, (_, code) => String.fromCodePoint(parseInt(code, 16)))
    .replace(/&(lt|gt|quot|apos|amp);/g, (_, name: string) => ({ lt: "<", gt: ">", quot: '"', apos: "'", amp: "&" })[name]!);
}
