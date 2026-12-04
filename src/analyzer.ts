import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Inconclusive } from "./inconclusive.js";

const jar = fileURLToPath(new URL("../analyzer/classgraph-4.8.196.jar", import.meta.url));
const dump = fileURLToPath(new URL("../analyzer/Dump.java", import.meta.url));

export class Analyzer {
  constructor(private readonly java: string) {}

  async classGraph(classDirectories: string[]): Promise<string> {
    const missing = classDirectories.find((directory) => !existsSync(directory));
    if (missing) throw new Inconclusive(`build.classes ${missing}: not found after the build`);
    try {
      return (await promisify(execFile)(this.java, ["-cp", jar, dump, ...classDirectories], { maxBuffer: 256 * 2 ** 20, timeout: 120_000 })).stdout;
    } catch (error) {
      throw new Inconclusive(`class graph: ${(error as Error).message.trim()}`);
    }
  }
}
