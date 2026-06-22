import { Command } from "commander";
import chalk from "chalk";
import spawn from "cross-spawn";

import { listInstalledMcps } from "./installer.js";
import { ALL_CLIENT_IDS, type ClientId, type McpServerSpec } from "./clients.js";
import { log } from "../../utils/logger.js";

const PROBE_TIMEOUT_MS = 4000;

interface ProbeResult {
  ok: boolean;
  stderr: string;
  exited: boolean;
  exitCode: number | null;
}

function probeStdioServer(spec: McpServerSpec): Promise<ProbeResult> {
  return new Promise((resolve) => {
    if (!spec.command) {
      resolve({ ok: false, stderr: "无 command 字段,无法探测", exited: true, exitCode: null });
      return;
    }
    const child = spawn(spec.command, spec.args ?? [], {
      env: { ...process.env, ...(spec.env ?? {}) },
      stdio: ["pipe", "pipe", "pipe"],
    });

    let stderrBuf = "";
    let exited = false;
    let exitCode: number | null = null;

    child.stderr?.on("data", (d) => {
      stderrBuf += d.toString();
    });
    child.on("error", (e) => {
      stderrBuf += `[spawn error] ${e.message}\n`;
      exited = true;
    });
    child.on("exit", (code) => {
      exited = true;
      exitCode = code;
    });

    const timer = setTimeout(() => {
      if (!exited) {
        try {
          child.kill();
        } catch {}
      }
      const looksOk = !stderrBuf.toLowerCase().includes("error") && !exited;
      resolve({ ok: looksOk, stderr: stderrBuf.trim(), exited, exitCode });
    }, PROBE_TIMEOUT_MS);

    child.on("exit", () => {
      clearTimeout(timer);
      const failedEarly = (exitCode ?? 0) !== 0;
      resolve({ ok: !failedEarly, stderr: stderrBuf.trim(), exited: true, exitCode });
    });
  });
}

async function doctorOne(client: ClientId, name: string, spec: McpServerSpec): Promise<void> {
  const transport = spec.type ?? (spec.url ? "http" : "stdio");
  console.log(chalk.cyan(`\n[${client}] ${name}  (${transport})`));

  if (transport === "http") {
    log.dim(`  http 传输: ${spec.url ?? (spec as any).serverUrl ?? "(无 url)"}`);
    log.dim(`  http 模式不在本机起进程,跳过 (TODO: 后续可加 HTTP HEAD 探测)`);
    return;
  }

  log.dim(`  尝试启动 ${spec.command} ${(spec.args ?? []).join(" ")} ...`);
  const r = await probeStdioServer(spec);
  if (r.ok) {
    log.success(`  能正常启动 (${PROBE_TIMEOUT_MS}ms 内未崩溃)`);
  } else if (r.exited && (r.exitCode ?? 0) !== 0) {
    log.error(`  启动失败 (exit=${r.exitCode})`);
    if (r.stderr) console.log(chalk.dim(r.stderr.split("\n").map((l) => `    ${l}`).join("\n")));
  } else {
    log.warn(`  stderr 含 error,可能配置有问题`);
    if (r.stderr) console.log(chalk.dim(r.stderr.split("\n").map((l) => `    ${l}`).join("\n")));
  }
}

export function registerMcpDoctorCommand(program: Command): void {
  program
    .command("doctor [name]")
    .description("尝试启动已装的 MCP server, 看能否正常拉起 (本机诊断)")
    .action(async (name: string | undefined) => {
      const targets: { client: ClientId; name: string; spec: McpServerSpec }[] = [];
      for (const c of ALL_CLIENT_IDS) {
        const servers = listInstalledMcps(c);
        if (!servers) continue;
        for (const [n, spec] of Object.entries(servers)) {
          if (name && n !== name) continue;
          targets.push({ client: c, name: n, spec });
        }
      }

      if (targets.length === 0) {
        if (name) log.warn(`未找到名为 '${name}' 的 MCP`);
        else log.warn("本机未装任何 MCP");
        return;
      }

      log.dim(`将探测 ${targets.length} 个 MCP 实例,每个最多 ${PROBE_TIMEOUT_MS}ms ...`);
      for (const t of targets) {
        await doctorOne(t.client, t.name, t.spec);
      }
      console.log();
    });
}
