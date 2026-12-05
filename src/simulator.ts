import { execFile } from "node:child_process";
import { X509Certificate } from "node:crypto";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { promisify } from "node:util";
import { demoClock, matchFingerprint, type Device, type Fingerprint } from "./device.js";
import { Inconclusive } from "./inconclusive.js";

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

export class Simulator implements Device {
  constructor(private readonly udid: string) {}

  async ready(ca: string): Promise<Fingerprint> {
    await this.simctl(["bootstatus", this.udid], 300_000);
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
    const display = await this.simctl(["io", this.udid, "enumerate"]);
    return {
      runtime: device.runtime,
      runtimeBuild: runtimes.runtimes.find(({ identifier }) => identifier === device.runtime)?.buildversion ?? "",
      deviceType: device.deviceTypeIdentifier,
      xcode: (await run("xcodebuild", ["-version"])).replace(/\s+/g, " "),
      screen: `${/^\s*width\s*=\s*(\d+)$/m.exec(display)?.[1]}x${/^\s*height\s*=\s*(\d+)$/m.exec(display)?.[1]}`,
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

  private async listing(): Promise<{ runtime: string; deviceTypeIdentifier: string; dataPath: string }> {
    const { devices } = JSON.parse(await this.simctl(["list", "devices", "-j"])) as { devices: Record<string, { udid: string; deviceTypeIdentifier: string; dataPath: string }[]> };
    const [runtime, device] = Object.entries(devices).flatMap(([runtime, listed]) => listed.filter(({ udid }) => udid === this.udid).map((found) => [runtime, found] as const))[0] ?? [];
    if (!runtime || !device) throw new Inconclusive(`simulator ${this.udid} not in simctl list devices`);
    return { runtime, deviceTypeIdentifier: device.deviceTypeIdentifier, dataPath: device.dataPath };
  }

  private defaults(args: string[]): Promise<string> {
    return this.simctl(["spawn", this.udid, "defaults", ...args]);
  }

  private simctl(args: string[], timeout?: number): Promise<string> {
    return run("xcrun", ["simctl", ...args], timeout);
  }
}

export function statusBar(listing: string): Fingerprint {
  return {
    clock: /^Time: *(\S*)/m.exec(listing)?.[1] ?? "",
    wifiBars: /WiFi Bars: (\d+)/.exec(listing)?.[1] ?? "",
    batteryLevel: /Battery Level: (\d+)/.exec(listing)?.[1] ?? "",
  };
}

async function run(command: string, args: string[], timeout = 60_000): Promise<string> {
  try {
    const { stdout } = await promisify(execFile)(command, args, { timeout });
    return stdout.trim();
  } catch (error) {
    throw new Inconclusive(`${command} ${args.join(" ")}: ${(error as Error).message.trim()}`);
  }
}
