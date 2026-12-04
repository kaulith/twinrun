import { execFile } from "node:child_process";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { Inconclusive } from "./inconclusive.js";

const jar = fileURLToPath(new URL("../analyzer/classgraph-4.8.196.jar", import.meta.url));
const dump = fileURLToPath(new URL("../analyzer/Dump.java", import.meta.url));
const models = fileURLToPath(new URL("../analyzer/Models.java", import.meta.url));

export class Analyzer {
  constructor(private readonly java: string) {}

  async classGraph(classDirectories: string[]): Promise<string> {
    return this.run("class graph", dump, classDirectories);
  }

  async models(classDirectories: string[]): Promise<string> {
    return this.run("models", models, classDirectories);
  }

  private async run(name: string, source: string, classDirectories: string[]): Promise<string> {
    const missing = classDirectories.find((directory) => !existsSync(directory));
    if (missing) throw new Inconclusive(`build.classes ${missing}: not found after the build`);
    try {
      return (await promisify(execFile)(this.java, ["-cp", jar, source, ...classDirectories], { maxBuffer: 256 * 2 ** 20, timeout: 120_000 })).stdout;
    } catch (error) {
      throw new Inconclusive(`${name}: ${(error as Error).message.trim()}`);
    }
  }
}
