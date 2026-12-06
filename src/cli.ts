#!/usr/bin/env node
import { execFileSync } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { once } from "node:events";
import { appendFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, isAbsolute, join, normalize } from "node:path";
import { parseArgs } from "node:util";
import { Adjudicator } from "./adjudicate.js";
import { Analyzer } from "./analyzer.js";
import { Builder, type Commits } from "./build.js";
import { compare } from "./compare.js";
import { parseConfig, type Config, type Platform } from "./config.js";
import { Emulator, type Device } from "./device.js";
import { Driver } from "./driver.js";
import { Explorer, maestroMcp } from "./explore.js";
import { GitHub } from "./github.js";
import { Inconclusive } from "./inconclusive.js";
import { Mock } from "./mock.js";
import { buildRegistry, readSources } from "./registry.js";
import { fitComment, parseResult, renderRecall, renderReport } from "./report.js";
import { drive } from "./run.js";
import { debugTrustFiles } from "./init.js";
import { record } from "./record.js";
import { Simulator } from "./simulator.js";
import { classify, measureRecall, parseSelection, selectScreens } from "./selection.js";

const { version } = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));

const usage = `usage: twinrun --version
       twinrun device ready (--serial <serial> | --udid <udid>) --ca <pem>
       twinrun device check (--serial <serial> | --udid <udid>) --fingerprint <json>
       twinrun mock --serial <serial> --har <har> --backend-host <host>...
       twinrun capture --serial <serial> --screen <id>... --out <dir>   (from the app repo root)
       twinrun compare --base <png> --head <png> --out <png>
       twinrun registry   (from the app repo root)
       twinrun select --base <commit> --head <commit> [--all]   (from the app repo root, head built)
       twinrun recall --builds <dir> --out <dir>   (after build --all and drive)
       twinrun classify --base <commit> --head <commit>   (from the app repo root)
       twinrun build --base <commit> --head <commit> --out <dir> [--local-file <path>...] [--all] [--ios]   (from the app repo root)
       twinrun drive (--serial <serial> | --udid <udid>) --ca <pem> --builds <dir> --out <dir> [--live]   (from the app repo root)
       twinrun run (--serial <serial> | --udid <udid>) --ca <pem> --base <commit> --head <commit> --out <dir>
                   [--local-file <path>...] [--live] [--all]   (from the app repo root)
       twinrun init --module <dir>   (from the app repo root)
       twinrun record --serial <serial> --ca <pem> --commit <commit> --out <har> [--local-file <path>...]
                      (from the app repo root)
       twinrun comment --out <dir> --repo <owner/name> --branch <owner:branch> --head <sha> [--ios]
                       (GITHUB_TOKEN in the environment)`;

  const secrets = Object.entries(process.env).flatMap(([name, value]) => (name.startsWith("MAESTRO_") && value ? [value] : []));
try {
  const { values, positionals } = parseArgs({
    options: {
      version: { type: "boolean" },
      serial: { type: "string" },
      udid: { type: "string" },
      ca: { type: "string" },
      fingerprint: { type: "string" },
      har: { type: "string" },
      "backend-host": { type: "string", multiple: true },
      screen: { type: "string", multiple: true },
      out: { type: "string" },
      base: { type: "string" },
      head: { type: "string" },
      "local-file": { type: "string", multiple: true },
      builds: { type: "string" },
      repo: { type: "string" },
      branch: { type: "string" },
      live: { type: "boolean" },
      all: { type: "boolean" },
      module: { type: "string" },
      commit: { type: "string" },
      ios: { type: "boolean" },
    },
    allowPositionals: true,
  });
  const command = positionals.join(" ");
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, "bin", "java") : "java";
  const { serial, udid, ca, fingerprint, har, "backend-host": backendHosts, screen: screenIds, out, base, head, "local-file": localFiles = [], builds, repo, branch, live = false, all = false, module, commit: recorded } = values;
  for (const file of localFiles) {
    if (isAbsolute(file) || normalize(file).startsWith("..") || !statSync(file, { throwIfNoEntry: false })?.isFile()) {
      throw new Error(`--local-file ${file}: expected a file inside this checkout`);
    }
  }
  if (serial && udid) throw new Error("--serial and --udid: expected one of them");
  const platform: Platform = udid || values.ios ? "ios" : "android";
  const deviceId = (serial ?? udid)!;
  const device = (): Device => (udid ? new Simulator(udid) : new Emulator(deviceId));
  const readConfig = () => parseConfig(readFileSync(".github/twinrun.yml", "utf8"), platform);
  const adjudicator = (config: Config) => config.ai && new Adjudicator(config.ai.endpoint, config.ai.model, process.env.TWINRUN_AI_KEY);
  const explorer = (config: Config, serial: string) =>
    config.ai && new Explorer(config.app.id, config.ai.endpoint, config.ai.model, process.env.TWINRUN_AI_KEY, config.caps.agentSteps, () => maestroMcp(serial));
  const buildSides = async (config: Config, commits: Commits, dir: string): Promise<boolean> => {
    const builder = new Builder(process.cwd(), config.build, localFiles, config.caps.timeoutMinutes);
    const files = classify(await builder.changedFiles(commits), config.ignore);
    if (files.every((file) => file.kind === "ignored")) return false;
    await builder.apps(commits, dir, async (worktree) => {
      const selection = await selectScreens(worktree, files, config, new Analyzer(java), (path) => builder.diff(commits, path), all, adjudicator(config));
      writeFileSync(join(dir, "selection.json"), JSON.stringify(selection, null, 2));
      if (all) {
        const prSelection = await selectScreens(worktree, files, config, new Analyzer(java), (path) => builder.diff(commits, path), false, adjudicator(config));
        writeFileSync(join(dir, "pr-selection.json"), JSON.stringify(prSelection, null, 2));
      }
      const classes = config.build.classes?.map((directory) => join(worktree, directory));
      writeFileSync(join(dir, "models.json"), classes ? await new Analyzer(java).models(classes) : "[]");
    });
    return true;
  };
  if (values.version) {
    console.log(version);
  } else if (command === "device ready" && (serial || udid) && ca) {
    // a path that is not a certificate is bad input, not an inconclusive device
    new X509Certificate(readFileSync(ca));
    console.log(JSON.stringify(await device().ready(ca), null, 2));
  } else if (command === "device check" && (serial || udid) && fingerprint) {
    console.log(JSON.stringify(await device().check(JSON.parse(readFileSync(fingerprint, "utf8"))), null, 2));
  } else if (command === "mock" && serial && har && backendHosts) {
    const mock = await Mock.start(new Emulator(serial), { hosts: backendHosts, har, signInRequests: [] });
    console.error("serving the HAR; Ctrl-C stops it and prints the misses");
    await once(process, "SIGINT");
    console.log(JSON.stringify(await mock.stop(), null, 2));
  } else if (command === "capture" && serial && screenIds && out) {
    const config = readConfig();
    const screens = screenIds.map((id) => {
      const screen = config.screens.find((s) => s.id === id);
      if (!screen) throw new Error(`--screen ${id}: not in .github/twinrun.yml`);
      return screen;
    });
    mkdirSync(out, { recursive: true });
    const driver = new Driver(serial, config.app.id);
    if (config.signIn) await driver.signIn(config.signIn);
    const screenshots = [];
    for (const screen of screens) screenshots.push(await driver.capture("goal" in screen ? await explorer(config, serial)!.reach(screen, out) : screen, out));
    console.log(JSON.stringify(screenshots, null, 2));
  } else if (command === "compare" && base && head && out) {
    const comparison = compare(readFileSync(base), readFileSync(head));
    if (comparison.changed) writeFileSync(out, comparison.crop);
    console.log(JSON.stringify({ ...comparison, crop: comparison.changed ? out : undefined }, null, 2));
  } else if (command === "registry") {
    console.log(JSON.stringify(buildRegistry(await readSources(process.cwd())), null, 2));
  } else if (command === "select" && base && head) {
    const config = readConfig();
    const commits = { base: commit("--base", base), head: commit("--head", head) };
    const builder = new Builder(process.cwd(), config.build, localFiles, config.caps.timeoutMinutes);
    const files = classify(await builder.changedFiles(commits), config.ignore);
    console.log(JSON.stringify(await selectScreens(process.cwd(), files, config, new Analyzer(java), (path) => builder.diff(commits, path), all, adjudicator(config)), null, 2));
  } else if (command === "recall" && builds && out) {
    const config = readConfig();
    const result = parseResult(readFileSync(join(out, "result.json"), "utf8"));
    if (!("screens" in result)) {
      if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderReport(result, (crop) => crop));
      throw new Inconclusive(`result.json: ${"inconclusive" in result ? result.inconclusive : "no screen affected"}, so recall is not measured`);
    }
    const picked = parseSelection(readFileSync(join(builds, "pr-selection.json"), "utf8"), config);
    const recall = measureRecall(result.screens.filter((screen) => screen.changed).map((screen) => screen.id), picked, config.smoke);
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, renderRecall(result, picked, recall));
    console.log(JSON.stringify(recall, null, 2));
  } else if (command === "classify" && base && head) {
    const config = readConfig();
    const commits = { base: commit("--base", base), head: commit("--head", head) };
    const builder = new Builder(process.cwd(), config.build, localFiles, config.caps.timeoutMinutes);
    console.log(JSON.stringify(classify(await builder.changedFiles(commits), config.ignore), null, 2));
  } else if (command === "build" && base && head && out) {
    const config = readConfig();
    const commits = { base: commit("--base", base), head: commit("--head", head) };
    if (!(await buildSides(config, commits, out))) {
      mkdirSync(out, { recursive: true });
      writeFileSync(join(out, "result.json"), JSON.stringify({ base: { commit: commits.base }, head: { commit: commits.head }, unaffected: true }, null, 2));
    }
    console.log(JSON.stringify(commits, null, 2));
  } else if (command === "drive" && deviceId && ca && builds && out) {
    new X509Certificate(readFileSync(ca));
    const config = readConfig();
    console.log(JSON.stringify(await drive({ config, platform, device: deviceId, ca, builds, out, live, secrets, explorer: explorer(config, deviceId) }), null, 2));
  } else if (command === "run" && deviceId && ca && base && head && out) {
    new X509Certificate(readFileSync(ca));
    const config = readConfig();
    const commits = { base: commit("--base", base), head: commit("--head", head) };
    const scratch = mkdtempSync(join(tmpdir(), "twinrun-run-"));
    try {
      if (!(await buildSides(config, commits, scratch))) throw new Error(`--base ${base} --head ${head}: every changed file is ignored, so no screen is affected`);
      console.log(JSON.stringify(await drive({ config, platform, device: deviceId, ca, builds: scratch, out, live, secrets, explorer: explorer(config, deviceId) }), null, 2));
    } finally {
      rmSync(scratch, { recursive: true });
    }
  } else if (command === "init" && module) {
    const manifest = join(module, "src", "main", "AndroidManifest.xml");
    if (!statSync(manifest, { throwIfNoEntry: false })?.isFile()) throw new Error(`--module ${module}: expected ${manifest}`);
    const done = ({ path, content }: { path: string; content: string }) => {
      const existing = statSync(path, { throwIfNoEntry: false }) && readFileSync(path, "utf8");
      return existing && (existing === content || existing.includes("<debug-overrides"));
    };
    const files = debugTrustFiles(module, readFileSync(manifest, "utf8"), (name) => readFileSync(join(module, "src", "main", "res", "xml", `${name}.xml`), "utf8")).filter((file) => !done(file));
    const existing = files.find((file) => statSync(file.path, { throwIfNoEntry: false }));
    if (existing) throw new Error(`${existing.path}: already exists; merge this into it by hand:\n${existing.content}`);
    for (const file of files) {
      mkdirSync(dirname(file.path), { recursive: true });
      writeFileSync(file.path, file.content);
    }
    console.log(JSON.stringify({ written: files.map((file) => file.path) }, null, 2));
  } else if (command === "record" && serial && ca && recorded && out) {
    new X509Certificate(readFileSync(ca));
    const config = readConfig();
    const sha = commit("--commit", recorded);
    const scratch = mkdtempSync(join(tmpdir(), "twinrun-record-build-"));
    try {
      await new Builder(process.cwd(), config.build, localFiles, config.caps.timeoutMinutes).app(sha, join(scratch, "app.apk"));
      console.log(JSON.stringify(await record(config, serial, ca, join(scratch, "app.apk"), out, secrets, explorer(config, serial)), null, 2));
    } finally {
      rmSync(scratch, { recursive: true });
    }
  } else if (command === "comment" && out && repo && branch && head) {
    if (!/^[\w.-]+\/[\w.-]+$/.test(repo)) throw new Error(`--repo ${repo}: expected owner/name`);
    if (!/^[\w-]+:\S+$/.test(branch)) throw new Error(`--branch ${branch}: expected owner:branch`);
    if (!/^[0-9a-f]{40}$/.test(head)) throw new Error(`--head ${head}: expected a commit SHA of 40 hex digits`);
    const token = process.env.GITHUB_TOKEN;
    if (!token) throw new Error("GITHUB_TOKEN: expected a token in the environment");
    const result = parseResult(readFileSync(join(out, "result.json"), "utf8"));
    if (result.head.commit !== head) throw new Error(`result.json head.commit ${result.head.commit}, expected ${head}`);
    const github = new GitHub(repo, token);
    const pr = await github.pullRequestAt(branch, head);
    const crops = "screens" in result ? result.screens.flatMap((screen) => ("crop" in screen ? [screen.crop] : [])) : [];
    const urls = await github.uploadCrops(Object.fromEntries(crops.map((crop) => [crop, readFileSync(join(out, crop))])));
    const report = renderReport(result, (crop) => urls[crop]);
    const body = fitComment(platform === "ios" ? report.replace(/^# twinrun\n/, "# twinrun on iOS\n") : report);
    console.log(JSON.stringify({ comment: (await github.upsertComment(pr, platform, body, "unaffected" in result)) ?? null }, null, 2));
    if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, body);
  } else {
    throw new Error(usage);
  }
} catch (error) {
  const message = secrets.reduce((text, secret) => text.replaceAll(secret, "***"), (error as Error).message);
  console.error(error instanceof Inconclusive ? `inconclusive: ${message}` : message);
  process.exitCode = error instanceof Inconclusive ? 2 : 1;
}

function commit(flag: string, revision: string): string {
  try {
    return execFileSync("git", ["rev-parse", "--verify", "--quiet", `${revision}^{commit}`], { encoding: "utf8" }).trim();
  } catch {
    throw new Error(`${flag} ${revision}: not a commit in this repository`);
  }
}

