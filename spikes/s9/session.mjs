// S9 session: a ready device, the app's committed fixtures behind the mock, the app installed and
// signed in, then agent.mjs once per goal from a fresh launch.
// node session.mjs <app checkout> <apk> <ca> <out dir> <endpoint> <model> <goals.json>
import { execFile } from "node:child_process";
import { readFile } from "node:fs/promises";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { parseConfig } from "../../dist/config.js";
import { Device } from "../../dist/device.js";
import { Driver } from "../../dist/driver.js";
import { Mock } from "../../dist/mock.js";

const [app, apk, ca, out, endpoint, model, goalsFile] = process.argv.slice(2).map((arg, i) => (i < 4 || i === 6 ? resolve(arg) : arg));
const serial = process.env.DEVICE ?? "emulator-5554";
const goals = JSON.parse(await readFile(goalsFile, "utf8"));
process.chdir(app);
const config = parseConfig(await readFile(".github/twinrun.yml", "utf8"));
const device = new Device(serial);
await device.ready(ca);
const mock = await Mock.start(device, config.backend);
const adb = (...args) => promisify(execFile)("adb", ["-s", serial, ...args]);
try {
  await device.installClean(config.app.id, apk);
  await new Driver(serial, config.app.id).signIn(config.signIn);
  for (const { id, goal, landing } of goals) {
    await adb("shell", "am", "force-stop", config.app.id);
    const launcher = (await adb("shell", "cmd", "package", "resolve-activity", "--brief", "-c", "android.intent.category.LAUNCHER", config.app.id)).stdout.trim().split("\n").at(-1);
    await adb("shell", "am", "start", "-W", "-n", launcher);
    await new Promise((done) => setTimeout(done, 3000));
    const agent = join(import.meta.dirname, "agent.mjs");
    const { stdout } = await promisify(execFile)("node", [agent, join(out, model.replaceAll(/[:/]/g, "_"), id), endpoint, model, config.app.id, goal, landing], {
      timeout: 1_200_000,
    }).catch((error) => ({ stdout: `${id}: ${error.message}` }));
    console.log(stdout.trim());
  }
} finally {
  const { misses } = await mock.stop();
  console.log(`backend misses: ${misses.filter((miss) => miss.backend).length}`);
}
