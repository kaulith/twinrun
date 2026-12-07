import { execFile } from "node:child_process";
import { copyFile, mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { stringify } from "yaml";
import type { ReachableScreen } from "./config.js";
import { demoClock } from "./device.js";
import { Inconclusive } from "./inconclusive.js";

export interface Launcher {
  launch(appId: string, deepLink?: string): Promise<void>;
}

export class Driver {
  // with a launcher (iOS, D57) twinrun starts the app and opens links; the flow does the rest
  constructor(
    private readonly device: string,
    private readonly appId: string,
    private readonly launcher?: Launcher,
  ) {}

  async signIn(flow: string): Promise<void> {
    const scratch = await mkdtemp(join(tmpdir(), "twinrun-driver-"));
    try {
      await this.launcher?.launch(this.appId);
      await this.test(flow, scratch, `sign in ${flow}`);
    } finally {
      await rm(scratch, { recursive: true });
    }
  }

  async capture(screen: ReachableScreen, dir: string): Promise<string> {
    const scratch = await mkdtemp(join(tmpdir(), "twinrun-driver-"));
    try {
      const flow = join(scratch, `${screen.id}.yaml`);
      if (this.launcher) await this.launcher.launch(this.appId, "deepLink" in screen ? screen.deepLink : undefined);
      await writeFile(flow, this.launcher ? launchedScreenFlow(this.appId, screen) : screenFlow(this.appId, screen));
      await this.test(flow, scratch, `screen ${screen.id}`);
      const taken = (await readdir(scratch, { recursive: true })).find((path) => path.endsWith(join("takeScreenshot", `${screen.id}.png`)));
      if (!taken) throw new Inconclusive(`screen ${screen.id}: no screenshot in Maestro's output`);
      const screenshot = join(dir, `${screen.id}.png`);
      await copyFile(join(scratch, taken), screenshot);
      if (this.launcher) {
        // steps are numbered, and the last one to warn is the flow's final step
        const hierarchy = (await readdir(scratch, { recursive: true })).filter((path) => path.includes("screen-hierarchy") && path.endsWith(".json")).sort().at(-1);
        if (!hierarchy) throw new Inconclusive(`screen ${screen.id}: no hierarchy in Maestro's output`);
        await copyFile(join(scratch, hierarchy), screenshot.replace(/\.png$/, ".json"));
      }
      return screenshot;
    } finally {
      await rm(scratch, { recursive: true });
    }
  }

  private async test(flow: string, scratch: string, what: string): Promise<void> {
    try {
      const outputs = ["--test-output-dir", join(scratch, "output"), "--debug-output", join(scratch, "debug")];
      await promisify(execFile)("maestro", ["--device", this.device, "test", ...outputs, flow], { timeout: 300_000 });
    } catch (error) {
      const { stdout, message } = error as { stdout?: string; message: string };
      throw new Inconclusive(`${what}: ${[...(stdout ?? "").matchAll(/FAILED\n\s*(?=(.+))/g)].at(-1)?.[1] ?? message.trim()}`);
    }
  }
}

export function screenFlow(appId: string, screen: ReachableScreen): string {
  const way = "deepLink" in screen ? { openLink: screen.deepLink } : { runFlow: resolve(screen.flow) };
  const { selected, ...label } = screen.identity;
  const identity = selected ? { selected: true, containsDescendants: [label] } : label;
  const demoStatusBar = { assertVisible: { id: "com.android.systemui:id/clock", text: demoClock } };
  return `${stringify({ appId })}---\n${stringify(["stopApp", way, { assertVisible: identity }, demoStatusBar, { takeScreenshot: screen.id }])}`;
}

export function launchedScreenFlow(appId: string, screen: ReachableScreen): string {
  // iOS may ask before opening a link in the app; the button is matched below that question, not the app's own "Open"
  // a slow runner can raise it after an optional tap's short look, so the tap repeats until the screen shows
  const linkDialog = { repeat: { while: { notVisible: screen.identity }, times: 5, commands: [{ tapOn: { text: "Open", below: "Open in .*", optional: true } }] } };
  const way = "flow" in screen ? [{ runFlow: resolve(screen.flow) }] : [linkDialog];
  // Maestro writes the hierarchy only for a step that warns, and a second Maestro run to read it costs a minute on a runner
  const hierarchy = { assertTrue: { condition: "${false}", optional: true } };
  return `${stringify({ appId })}---\n${stringify([...way, { assertVisible: screen.identity }, { takeScreenshot: screen.id }, hierarchy], { aliasDuplicateObjects: false })}`;
}
