import { spawn, type ChildProcess } from "node:child_process";
import { once } from "node:events";
import { closeSync, openSync } from "node:fs";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { createRequire } from "node:module";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { parse } from "yaml";
import type { Config } from "./config.js";
import type { Emulator } from "./device.js";
import { Inconclusive } from "./inconclusive.js";
import { until } from "./until.js";

export interface Miss {
  method: string;
  url: string;
  backend: boolean;
}

const prismCli = createRequire(import.meta.url).resolve("@stoplight/prism-cli/dist/index.js");
const replayAddon = fileURLToPath(new URL("../addons/replay.py", import.meta.url));
const recordAddon = fileURLToPath(new URL("../addons/record.py", import.meta.url));

export type Backend = Config["backend"] | (Pick<Config["backend"], "hosts" | "signInRequests"> & { models: string });

export interface Traffic {
  misses: Miss[];
  answeredLive: Miss[];
}

interface Server {
  child: ChildProcess;
  exited: Promise<unknown>;
}

export class Mock {
  private constructor(
    private readonly device: Emulator,
    private readonly processes: Server[],
    private readonly scratch: string,
  ) {}

  static async start(device: Emulator, backend: Backend, live = false): Promise<Mock> {
    return Mock.launch(device, backend.hosts, async (scratch, processes) => {
      const spec = "spec" in backend ? await Mock.prism(backend.spec, scratch, processes) : [];
      return [
        ["-s", replayAddon, "--set", `misses=${join(scratch, "misses.jsonl")}`, "--set", `answered_live=${join(scratch, "live.jsonl")}`],
        "har" in backend && backend.har !== undefined ? ["--set", `har=${backend.har}`] : [],
        backend.signInRequests.flatMap((url) => ["--set", `sign_in_requests=${url}`]),
        live ? ["--set", "live=true"] : [],
        "models" in backend ? ["--set", `models=${backend.models}`] : [],
        spec,
      ];
    });
  }

  static async record(device: Emulator, hosts: string[], recording: string): Promise<Mock> {
    return Mock.launch(device, hosts, async (scratch) => [["-s", recordAddon, "--set", `refused=${join(scratch, "misses.jsonl")}`, "--set", `recording=${recording}`]]);
  }

  private static async prism(spec: string, scratch: string, processes: Server[]): Promise<string[]> {
    const document = parse(await readFile(spec, "utf8")) as { servers?: unknown };
    const servers = Array.isArray(document.servers) ? document.servers : [];
    const basePaths = servers.flatMap((server) => {
      const url = typeof server === "object" && server !== null ? (server as { url?: unknown }).url : undefined;
      return typeof url === "string" ? [new URL(url, "http://server").pathname.replace(/\/$/, "")] : [];
    });
    const args = [prismCli, "mock", spec, "--dynamic", "--seed", "twinrun", "--host", "127.0.0.1", "--port", "0"];
    const prism = await serve("prism", process.execPath, args, join(scratch, "prism.log"));
    processes.push(prism);
    return [["--set", `spec_server=http://127.0.0.1:${prism.port}`], basePaths.flatMap((path) => ["--set", `spec_base_paths=${path}`])].flat();
  }

  private static async launch(device: Emulator, hosts: string[], addon: (scratch: string, processes: Server[]) => Promise<string[][]>): Promise<Mock> {
    const scratch = await mkdtemp(join(tmpdir(), "twinrun-mock-"));
    await writeFile(join(scratch, "misses.jsonl"), "");
    await writeFile(join(scratch, "live.jsonl"), "");
    const processes: Server[] = [];
    try {
      const args = [["--listen-host", "127.0.0.1", "-p", "0", "--set", "connection_strategy=lazy"], ...(await addon(scratch, processes)), hosts.flatMap((host) => ["--set", `backend_hosts=${host}`])].flat();
      const mitmdump = await serve("mitmdump", "mitmdump", args, join(scratch, "mitmdump.log"));
      processes.push(mitmdump);
      await device.useProxy(`10.0.2.2:${mitmdump.port}`);
    } catch (error) {
      await stopAll(processes);
      await rm(scratch, { recursive: true });
      throw error;
    }
    return new Mock(device, processes, scratch);
  }

  async stop(): Promise<Traffic> {
    await this.device.clearProxy();
    await stopAll(this.processes);
    const lines = async (name: string) => (await readFile(join(this.scratch, name), "utf8")).split("\n").filter(Boolean).map((line) => JSON.parse(line) as Miss);
    const traffic = { misses: await lines("misses.jsonl"), answeredLive: await lines("live.jsonl") };
    await rm(this.scratch, { recursive: true });
    return traffic;
  }
}

export function listeningPort(log: string): number | undefined {
  const port = /listening (?:at|on) \S+:(\d+)/.exec(log)?.[1];
  return port === undefined ? undefined : Number(port);
}

async function serve(name: string, command: string, args: string[], log: string): Promise<Server & { port: number }> {
  const output = openSync(log, "w");
  const child = spawn(command, args, { stdio: ["ignore", output, output], env: { ...process.env, PYTHONUNBUFFERED: "1" } });
  closeSync(output);
  const started = { child, exited: once(child, "exit") };
  let port: number | undefined;
  try {
    await until(`${name} to listen`, async () => child.exitCode !== null || (port = listeningPort(await readFile(log, "utf8"))) !== undefined, 30);
    if (child.exitCode !== null) throw new Inconclusive(`${name} exited: ${(await readFile(log, "utf8")).trim()}`);
  } catch (error) {
    await stopAll([started]);
    throw error;
  }
  return { ...started, port: port as number };
}

async function stopAll(processes: Server[]): Promise<void> {
  for (const { child, exited } of [...processes].reverse()) {
    if (child.exitCode === null) child.kill("SIGINT");
    await exited;
  }
}
