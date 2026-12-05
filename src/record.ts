import { execFile } from "node:child_process";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import type { Config } from "./config.js";
import { Emulator } from "./device.js";
import { Driver } from "./driver.js";
import type { Explorer } from "./explore.js";
import { Inconclusive } from "./inconclusive.js";
import { Mock, type Miss } from "./mock.js";

export interface Recording {
  entries: number;
  refused: Miss[];
}

export async function record(config: Config, serial: string, ca: string, apk: string, har: string, secrets: string[], explorer?: Explorer): Promise<Recording> {
  const device = new Emulator(serial);
  await device.ready(ca);
  const driver = new Driver(serial, config.app.id);
  const scratch = await mkdtemp(join(tmpdir(), "twinrun-record-"));
  try {
    const flows = join(scratch, "recording.flows");
    const mock = await Mock.record(device, config.backend.hosts, flows);
    try {
      await device.installClean(config.app.id, apk);
      if (config.signIn) await driver.signIn(config.signIn);
      for (const screen of config.screens) await driver.capture("goal" in screen ? await explorer!.reach(screen, scratch) : screen, scratch);
    } catch (error) {
      await mock.stop();
      throw error;
    }
    const { misses: refused } = await mock.stop();
    await promisify(execFile)("mitmdump", ["-q", "-nr", flows, "--set", `hardump=${har}`]).catch((error: Error) => {
      throw new Inconclusive(`mitmdump hardump: ${error.message}`);
    });
    const credentials = secrets.filter((secret) => !/^https?:\/\//.test(secret));
    const scrubbed = credentials.reduce((text, secret) => text.replaceAll(JSON.stringify(secret).slice(1, -1), "***"), await readFile(har, "utf8"));
    await writeFile(har, scrubbed);
    const entries = (JSON.parse(scrubbed) as { log: { entries: unknown[] } }).log.entries.length;
    if (entries === 0) throw new Inconclusive(`recording ${har}: 0 backend GETs kept, expected at least one from ${config.backend.hosts.join(", ")}`);
    return { entries, refused };
  } finally {
    await rm(scratch, { recursive: true });
  }
}
