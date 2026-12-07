import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { countModels, readBuilds, sideApp, type Commits } from "./build.js";
import { compare } from "./compare.js";
import type { Config, Platform, ReachableScreen } from "./config.js";
import { Emulator, type Crash, type Device } from "./device.js";
import { Driver } from "./driver.js";
import type { Explorer } from "./explore.js";
import { regionLabels } from "./hierarchy.js";
import { Inconclusive } from "./inconclusive.js";
import { Mock, type Backend, type Miss } from "./mock.js";
import { parseSelection, type Selection } from "./selection.js";
import { Simulator } from "./simulator.js";
import { reasonLimit, renderReport, type BackendMode, type ComparedRun, type RunResult, type ScreenResult, type Side } from "./report.js";

export interface DriveOptions {
  config: Config;
  platform: Platform;
  device: string;
  ca: string;
  builds: string;
  out: string;
  live: boolean;
  secrets: string[];
  explorer?: Explorer;
}

export async function drive(options: DriveOptions): Promise<ComparedRun> {
  const commits = await readBuilds(options.builds, options.config.build);
  const selection = parseSelection(await readFile(join(options.builds, "selection.json"), "utf8"), options.config);
  const save = async (result: RunResult) => {
    await mkdir(options.out, { recursive: true });
    await writeFile(join(options.out, "result.json"), JSON.stringify(result, null, 2));
    await writeFile(join(options.out, "report.md"), renderReport(result, (crop) => crop));
  };
  try {
    const result = await compareSides(options, commits, selection);
    await save(result);
    return result;
  } catch (error) {
    if (error instanceof Inconclusive) {
      const reason = redact(error.message, options.secrets);
      await save({ base: { commit: commits.base }, head: { commit: commits.head }, inconclusive: reason.slice(0, reasonLimit) });
    }
    throw error;
  }
}

async function compareSides({ config: configured, platform, device: id, ca, builds, out, live, secrets, explorer }: DriveOptions, commits: Commits, selection: Selection): Promise<ComparedRun> {
  const config = { ...configured, screens: selection.screens.map(({ id }) => configured.screens.find((screen) => screen.id === id)!) };
  const simulator = platform === "ios" ? new Simulator(id) : undefined;
  const device: Device = simulator ?? new Emulator(id);
  const started = Date.now();
  const progress = (step: string) => console.error(`twinrun ${Math.round((Date.now() - started) / 1000)}s: ${step}`);
  const fingerprint = await device.ready(ca);
  progress("device ready");
  const driver = new Driver(id, config.app.id, simulator);
  const crashes = async () => (await device.crashes(config.app.id)).map((crash) => ({ ...crash, summary: redact(crash.summary, secrets) }));
  const frozen = new Map<string, ReachableScreen>();
  const capture = async (mock: Mock, side: "base" | "head", dir: string) => {
    const screenshots: Shot[] = [];
    progress(`${side} mock up`);
    try {
      await device.clearCrashes();
      await device.installClean(config.app.id, join(builds, sideApp(config.build, side)));
      progress(`${side} installed`);
      if (config.signIn) await driver.signIn(config.signIn);
      progress(`${side} signed in`);
      await mkdir(dir, { recursive: true });
      for (const screen of config.screens) {
        if (!("goal" in screen)) {
          screenshots.push(await driver.capture(screen, dir));
        } else if (side === "base") {
          if (!frozen.has(screen.id)) frozen.set(screen.id, await explorer!.reach(screen, join(out, "agent")));
          screenshots.push(await driver.capture(frozen.get(screen.id)!, dir).catch((error: Error) => {
            throw error instanceof Inconclusive ? new Inconclusive(`the agent's flow failed its replay on base, so it was not frozen: ${error.message}`) : error;
          }));
        } else {
          const shot = await driver.capture(frozen.get(screen.id)!, dir).catch((error: Error) => {
            if (error instanceof Inconclusive) return { diverged: redact(error.message, secrets) };
            throw error;
          });
          screenshots.push(shot);
          if (typeof shot !== "string") continue;
        }
        progress(`${side} ${screen.id} captured`);
        await writeFile(join(dir, `${screen.id}.xml`), await device.hierarchy(join(dir, `${screen.id}.png`)));
        progress(`${side} ${screen.id} hierarchy read`);
      }
    } catch (error) {
      await mock.stop();
      const stopped = await crashes();
      if (error instanceof Inconclusive && stopped.length > 0) {
        throw new Inconclusive(`${side}: the app stopped: ${stopped.map(({ kind, summary }) => `${kind} ${summary}`).join("; ")}; ${error.message}`);
      }
      throw error;
    }
    const traffic = await mock.stop();
    const stopped = await crashes();
    await device.check(fingerprint);
    progress(`${side} done`);
    return { screenshots, ...traffic, crashes: stopped };
  };
  const scratch = await mkdtemp(join(tmpdir(), "twinrun-recording-"));
  try {
    const recording = join(scratch, "recording.flows");
    if (live) await capture(await Mock.record(device, config.backend.hosts, recording), "base", join(scratch, "record"));
    const { hosts, signInRequests } = config.backend;
    const models = join(builds, "models.json");
    const mode: BackendMode = live ? "live" : "spec" in config.backend ? "spec" : config.backend.har ? "fixtures" : (await countModels(models)) > 0 ? "models" : "none";
    const backend: Backend = mode === "live" ? { hosts, signInRequests, har: recording } : mode === "models" ? { hosts, signInRequests, models } : config.backend;
    const before = await capture(await Mock.start(device, backend, live), "base", join(out, "base"));
    const after = await capture(await Mock.start(device, backend, live), "head", join(out, "head"));
    return { backend: mode, ...(await compareScreens(selection, before, after, out, commits)), skipped: selection.skipped };
  } finally {
    await rm(scratch, { recursive: true });
  }
}

type Shot = string | { diverged: string };

interface Captured {
  screenshots: Shot[];
  misses: Miss[];
  answeredLive: Miss[];
  crashes: Crash[];
}

async function compareScreens(selection: Selection, before: Captured, after: Captured, out: string, commits: Commits): Promise<Omit<ComparedRun, "backend" | "skipped">> {
  const screens: ScreenResult[] = [];
  for (const [i, { id, evidence }] of selection.screens.entries()) {
    const [baseShot, headShot] = [before.screenshots[i] as string, after.screenshots[i]];
    if (typeof headShot !== "string") {
      screens.push({ id, evidence, changed: true, diverged: headShot.diverged.slice(0, reasonLimit) });
      continue;
    }
    const comparison = compare(await readFile(baseShot), await readFile(headShot));
    if (comparison.changed) {
      const crop = join("crops", `${id}.png`);
      await mkdir(join(out, "crops"), { recursive: true });
      await writeFile(join(out, crop), comparison.crop);
      const hierarchy = (screenshot: string) => readFile(screenshot.replace(/\.png$/, ".xml"), "utf8");
      const labels = regionLabels(await hierarchy(baseShot), await hierarchy(headShot), comparison.region);
      screens.push({ id, evidence, changed: true, pixels: comparison.pixels, crop, labels });
    } else {
      screens.push({ id, evidence, changed: false });
    }
  }
  const side = (commit: string, { misses, answeredLive, crashes }: Captured): Side => ({
    commit,
    misses: misses.filter((miss) => miss.backend).map(({ method, url }) => ({ method, url })),
    otherHostMisses: misses.filter((miss) => !miss.backend).length,
    answeredLive,
    crashes,
  });
  return { base: side(commits.base, before), head: side(commits.head, after), screens };
}

function redact(text: string, secrets: string[]): string {
  return secrets.reduce((redacted, secret) => redacted.replaceAll(secret, "***"), text);
}
