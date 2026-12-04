import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBuilds, type Commits } from "./build.js";
import { compare } from "./compare.js";
import type { Config } from "./config.js";
import { Device } from "./device.js";
import { Driver } from "./driver.js";
import { Inconclusive } from "./inconclusive.js";
import { Mock, type Miss } from "./mock.js";
import { reasonLimit, renderReport, type ComparedRun, type RunResult, type ScreenResult } from "./report.js";

export interface DriveOptions {
  config: Config;
  serial: string;
  ca: string;
  builds: string;
  out: string;
  live: boolean;
  secrets: string[];
}

export async function drive(options: DriveOptions): Promise<ComparedRun> {
  const commits = await readBuilds(options.builds);
  const save = async (result: RunResult) => {
    await mkdir(options.out, { recursive: true });
    await writeFile(join(options.out, "result.json"), JSON.stringify(result, null, 2));
    await writeFile(join(options.out, "report.md"), renderReport(result, (crop) => crop));
  };
  try {
    const result = await compareSides(options, commits);
    await save(result);
    return result;
  } catch (error) {
    if (error instanceof Inconclusive) {
      const reason = options.secrets.reduce((message, secret) => message.replaceAll(secret, "***"), error.message);
      await save({ base: { commit: commits.base }, head: { commit: commits.head }, inconclusive: reason.slice(0, reasonLimit) });
    }
    throw error;
  }
}

async function compareSides({ config, serial, ca, builds, out, live }: DriveOptions, commits: Commits): Promise<ComparedRun> {
  const device = new Device(serial);
  const fingerprint = await device.ready(ca);
  const driver = new Driver(serial, config.app.id);
  const capture = async (mock: Mock, side: "base" | "head", dir: string) => {
    const screenshots: string[] = [];
    try {
      await device.installClean(config.app.id, join(builds, `${side}.apk`));
      if (config.signIn) await driver.signIn(config.signIn);
      await mkdir(dir, { recursive: true });
      for (const screen of config.screens) screenshots.push(await driver.capture(screen, dir));
    } catch (error) {
      await mock.stop();
      throw error;
    }
    const traffic = await mock.stop();
    await device.check(fingerprint);
    return { screenshots, ...traffic };
  };
  const scratch = await mkdtemp(join(tmpdir(), "twinrun-recording-"));
  try {
    const recording = join(scratch, "recording.flows");
    if (live) await capture(await Mock.record(device, config.backend.hosts, recording), "base", join(scratch, "record"));
    const backend = live ? { hosts: config.backend.hosts, signInRequests: config.backend.signInRequests, har: recording } : config.backend;
    const before = await capture(await Mock.start(device, backend, live), "base", join(out, "base"));
    const after = await capture(await Mock.start(device, backend, live), "head", join(out, "head"));
    return { backend: live ? "live" : "spec" in config.backend ? "spec" : config.backend.har ? "fixtures" : "none", ...(await compareScreens(config, before, after, out, commits)) };
  } finally {
    await rm(scratch, { recursive: true });
  }
}

interface Captured {
  screenshots: string[];
  misses: Miss[];
  answeredLive: Miss[];
}

async function compareScreens(config: Config, before: Captured, after: Captured, out: string, commits: Commits): Promise<Omit<ComparedRun, "backend">> {
  const screens: ScreenResult[] = [];
  for (const [i, { id }] of config.screens.entries()) {
    const comparison = compare(await readFile(before.screenshots[i]), await readFile(after.screenshots[i]));
    if (comparison.changed) {
      const crop = join("crops", `${id}.png`);
      await mkdir(join(out, "crops"), { recursive: true });
      await writeFile(join(out, crop), comparison.crop);
      screens.push({ id, changed: true, pixels: comparison.pixels, crop });
    } else {
      screens.push({ id, changed: false });
    }
  }
  return {
    base: { commit: commits.base, misses: before.misses, answeredLive: before.answeredLive },
    head: { commit: commits.head, misses: after.misses, answeredLive: after.answeredLive },
    screens,
  };
}
