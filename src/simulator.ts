import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { mkdtemp, readdir, readFile, rm, stat } from "node:fs/promises";
import { homedir, tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { demoClock, matchFingerprint, summaryLimit, type Crash, type Device, type Fingerprint } from "./device.js";
import type { Launcher } from "./driver.js";
import { Inconclusive } from "./inconclusive.js";
import { until } from "./until.js";

const pinned: Fingerprint = {
  clock: demoClock,
  wifiBars: "3",
  batteryLevel: "100",
  appearance: "light",
  contentSize: "large",
  increaseContrast: "disabled",
  languages: "en-US",
  locale: "en_US",
  reduceMotion: "0",
};

const trustStore = join("private", "var", "protected", "trustd", "private", "TrustStore.sqlite3");

const proxySource = fileURLToPath(new URL("../addons/ios-proxy.c", import.meta.url));

const crashReports = join(homedir(), "Library", "Logs", "DiagnosticReports");

export class Simulator implements Device, Launcher {
  private crashesSince = 0;
  private proxy?: string;
  private proxyLibrary?: string;

  constructor(private readonly udid: string) {}

  async ready(ca: string): Promise<Fingerprint> {
    await this.simctl(["bootstatus", this.udid]);
    // the override is an instant the simulator shows in its time zone, which is the host's
    const noon = new Date();
    noon.setHours(Number(demoClock.slice(0, 2)), Number(demoClock.slice(3)), 0, 0);
    await this.simctl(["status_bar", this.udid, "override", "--time", noon.toISOString(), "--dataNetwork", "wifi", "--wifiMode", "active", "--wifiBars", "3", "--cellularMode", "notSupported", "--batteryState", "charged", "--batteryLevel", "100", "--operatorName", ""]);
    await this.simctl(["ui", this.udid, "appearance", "light"]);
    await this.simctl(["ui", this.udid, "content_size", "large"]);
    await this.simctl(["ui", this.udid, "increase_contrast", "disabled"]);
    // a new simulator takes the host's language and region
    await this.defaults(["write", "-g", "AppleLanguages", "-array", "en-US"]);
    await this.defaults(["write", "-g", "AppleLocale", "en_US"]);
    await this.defaults(["write", "com.apple.Accessibility", "ReduceMotionEnabled", "-bool", "false"]);
    await this.trust(ca);
    const fingerprint = await this.fingerprint();
    matchFingerprint(pinned, fingerprint);
    return fingerprint;
  }

  async check(expected: Fingerprint): Promise<Fingerprint> {
    const fingerprint = await this.fingerprint();
    matchFingerprint(expected, fingerprint);
    return fingerprint;
  }

  async useProxy(port: number): Promise<void> {
    if (!this.proxyLibrary) {
      const library = join(tmpdir(), "twinrun-ios-proxy.dylib");
      await run("xcrun", ["-sdk", "iphonesimulator", "clang", "-dynamiclib", "-target", "arm64-apple-ios17.0-simulator", "-framework", "CoreFoundation", "-framework", "SystemConfiguration", "-framework", "CFNetwork", "-o", library, proxySource]);
      this.proxyLibrary = library;
    }
    this.proxy = `127.0.0.1:${port}`;
  }

  async clearProxy(): Promise<void> {
    this.proxy = undefined;
  }

  // D56 and D57: the proxy reaches the app only through simctl launch, so twinrun starts the app
  async launch(appId: string, deepLink?: string): Promise<void> {
    if (!this.proxy || !this.proxyLibrary) throw new Inconclusive(`launch ${appId}: no mock to route the app to`);
    await this.simctl(["terminate", this.udid, appId]).catch(() => undefined);
    const env = { ...process.env, SIMCTL_CHILD_DYLD_INSERT_LIBRARIES: this.proxyLibrary, SIMCTL_CHILD_TWINRUN_PROXY: this.proxy };
    await run("xcrun", ["simctl", "launch", this.udid, appId], 60_000, env);
    if (deepLink) await this.simctl(["openurl", this.udid, deepLink]);
  }

  async installClean(appId: string, app: string): Promise<void> {
    const unpacked = await mkdtemp(join(tmpdir(), "twinrun-app-"));
    try {
      await run("ditto", ["-x", "-k", app, unpacked]);
      const bundle = (await readdir(unpacked)).find((name) => name.endsWith(".app"));
      if (!bundle) throw new Inconclusive(`${app}: no .app inside`);
      await this.simctl(["uninstall", this.udid, appId]);
      await this.simctl(["install", this.udid, join(unpacked, bundle)]);
      // install returns before the app is registered on a slow machine
      await until(`${appId} to be installed`, async () => Boolean(await this.simctl(["get_app_container", this.udid, appId])), 120);
    } finally {
      await rm(unpacked, { recursive: true });
    }
  }

  async clearCrashes(): Promise<void> {
    this.crashesSince = Date.now();
  }

  // the simulator's crash reports land on the host, among the Mac's own and other simulators'
  async crashes(appId: string): Promise<Crash[]> {
    const names = (await readdir(crashReports).catch(() => [])).filter((name) => name.endsWith(".ips"));
    const crashes: Crash[] = [];
    for (const name of names) {
      const path = join(crashReports, name);
      if ((await stat(path)).mtimeMs < this.crashesSince) continue;
      const crash = parseCrashReport(await readFile(path, "utf8"), appId, this.udid);
      if (crash) crashes.push(crash);
    }
    return crashes;
  }

  // the capture flow left Maestro's hierarchy beside its screenshot
  async hierarchy(screenshot: string): Promise<string> {
    const json = screenshot.replace(/\.png$/, ".json");
    const hierarchy = await readFile(json, "utf8");
    await rm(json);
    return hierarchyXml(hierarchy, Number((await this.screen()).split("x")[0]));
  }

  private async trust(ca: string): Promise<void> {
    await this.simctl(["keychain", this.udid, "add-root-cert", ca]);
    const certificate = new X509Certificate(await readFile(ca)).raw;
    const store = join((await this.listing()).dataPath, trustStore);
    const stores = await Promise.all([store, `${store}-wal`].map((file) => readFile(file).catch(() => Buffer.alloc(0))));
    if (!stores.some((bytes) => bytes.includes(certificate))) throw new Inconclusive(`${ca} not in the simulator's trust store after add-root-cert`);
  }

  private async fingerprint(): Promise<Fingerprint> {
    const device = await this.listing();
    const runtimes = JSON.parse(await this.simctl(["list", "runtimes", "-j"])) as { runtimes: { identifier: string; buildversion: string }[] };
    return {
      runtime: device.runtime,
      runtimeBuild: runtimes.runtimes.find(({ identifier }) => identifier === device.runtime)?.buildversion ?? "",
      deviceType: device.deviceTypeIdentifier,
      xcode: (await run("xcodebuild", ["-version"])).replace(/\s+/g, " "),
      screen: await this.screen(),
      timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ...statusBar(await this.simctl(["status_bar", this.udid, "list"])),
      appearance: await this.simctl(["ui", this.udid, "appearance"]),
      contentSize: await this.simctl(["ui", this.udid, "content_size"]),
      increaseContrast: await this.simctl(["ui", this.udid, "increase_contrast"]),
      languages: (await this.defaults(["read", "-g", "AppleLanguages"])).replace(/[()\s"]/g, ""),
      locale: await this.defaults(["read", "-g", "AppleLocale"]),
      reduceMotion: await this.defaults(["read", "com.apple.Accessibility", "ReduceMotionEnabled"]),
    };
  }

  private async screen(): Promise<string> {
    const display = await this.simctl(["io", this.udid, "enumerate"]);
    return `${/^\s*width\s*=\s*(\d+)$/m.exec(display)?.[1]}x${/^\s*height\s*=\s*(\d+)$/m.exec(display)?.[1]}`;
  }

  private async listing(): Promise<{ runtime: string; deviceTypeIdentifier: string; dataPath: string }> {
    const { devices } = JSON.parse(await this.simctl(["list", "devices", "-j"])) as { devices: Record<string, { udid: string; deviceTypeIdentifier: string; dataPath: string }[]> };
    const [runtime, device] = Object.entries(devices).flatMap(([runtime, listed]) => listed.filter(({ udid }) => udid === this.udid).map((found) => [runtime, found] as const))[0] ?? [];
    if (!runtime || !device) throw new Inconclusive(`simulator ${this.udid} not in simctl list devices`);
    return { runtime, deviceTypeIdentifier: device.deviceTypeIdentifier, dataPath: device.dataPath };
  }

  private defaults(args: string[]): Promise<string> {
    return this.simctl(["spawn", this.udid, "defaults", ...args]);
  }

  // a runner just after boot took over a minute to answer a settings change; the install needed the same
  private simctl(args: string[]): Promise<string> {
    return run("xcrun", ["simctl", ...args], 300_000);
  }
}

export function statusBar(listing: string): Fingerprint {
  return {
    clock: /^Time: *(\S*)/m.exec(listing)?.[1] ?? "",
    wifiBars: /WiFi Bars: (\d+)/.exec(listing)?.[1] ?? "",
    batteryLevel: /Battery Level: (\d+)/.exec(listing)?.[1] ?? "",
  };
}

interface CrashReport {
  procPath?: string;
  exception?: { type?: string; signal?: string };
  asi?: Record<string, string[]>;
  faultingThread?: number;
  threads?: { frames?: { imageIndex: number; symbol?: string; sourceFile?: string; sourceLine?: number }[] }[];
  usedImages?: { path?: string }[];
}

export function parseCrashReport(report: string, appId: string, udid: string): Crash | undefined {
  const newline = report.indexOf("\n");
  const header = JSON.parse(report.slice(0, newline)) as { bundleID?: string };
  if (header.bundleID !== appId) return undefined;
  const body = JSON.parse(report.slice(newline + 1)) as CrashReport;
  if (!body.procPath?.includes(`/Devices/${udid}/`)) return undefined;
  const frames = body.threads?.[body.faultingThread ?? 0]?.frames ?? [];
  const own = frames.find((frame) => body.usedImages?.[frame.imageIndex]?.path?.includes(".app/"));
  const at = own ? ` at ${own.symbol ?? "?"}${own.sourceFile ? ` (${own.sourceFile}:${own.sourceLine})` : ""}` : "";
  const message = Object.values(body.asi ?? {}).flat()[0];
  const summary = `${body.exception?.type} (${body.exception?.signal})${message ? `: ${message}` : ""}${at}`;
  return { kind: "crash", summary: summary.slice(0, summaryLimit) };
}

interface Element {
  attributes?: Record<string, string>;
  children?: Element[];
}

// Maestro's iOS hierarchy is JSON in points; D46's labels read uiautomator's XML in pixels
export function hierarchyXml(json: string, screenWidth: number): string {
  const elements: { attributes: Record<string, string>; box: number[] }[] = [];
  const visit = ({ attributes = {}, children = [] }: Element) => {
    const box = /^\[(-?\d+),(-?\d+)\]\[(-?\d+),(-?\d+)\]$/.exec(attributes.bounds ?? "")?.slice(1).map(Number);
    if (box) elements.push({ attributes, box });
    children.forEach(visit);
  };
  visit(JSON.parse(json) as Element);
  // the root's bounds are [0,0][0,0]; the widest element spans the screen
  const scale = screenWidth / Math.max(...elements.map(({ box }) => box[2]));
  const escape = (text: string) => text.replace(/[&<>"]/g, (c) => `&#${c.charCodeAt(0)};`);
  const nodes = elements.map(({ attributes, box }) => {
    const [left, top, right, bottom] = box.map((value) => Math.round(value * scale));
    return `<node text="${escape(attributes.text ?? "")}" content-desc="${escape(attributes.accessibilityText ?? "")}" bounds="[${left},${top}][${right},${bottom}]"/>`;
  });
  return `<hierarchy>${nodes.join("")}</hierarchy>`;
}

async function run(command: string, args: string[], timeout = 60_000, env?: NodeJS.ProcessEnv): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(command, args, { timeout, env });
    return stdout.trim();
  } catch (error) {
    throw new Inconclusive(`${command} ${args.join(" ")}: ${(error as Error).message.trim()}`);
  }
}
