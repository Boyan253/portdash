import { execSync } from "child_process";
import * as path from "path";
import * as fs from "fs";
import * as net from "net";
import * as http from "http";

export interface PortEntry {
  port: number;
  pid: number;
  protocol: "tcp" | "udp";
  address: string;
  processName: string;
  command: string;
  cwd: string;
  projectName: string | null;
  projectType: string | null;
  memoryMB: number;
  health: "healthy" | "unhealthy" | "unknown" | "checking";
}

export interface ProjectGroup {
  name: string;
  type: string | null;
  path: string;
  services: PortEntry[];
  healthySummary: string; // "2/3 healthy"
}

const isWindows = process.platform === "win32";
let debugMode = false;
const debugMessages: string[] = [];

export function setDebugMode(enabled: boolean): void {
  debugMode = enabled;
}

export function getDebugMessages(): string[] {
  return debugMessages;
}

function debugLog(msg: string): void {
  debugMessages.push(msg);
}

export async function scanPorts(): Promise<PortEntry[]> {
  const raw = getRawPorts();
  const entries: PortEntry[] = [];
  const seenPorts = new Set<number>();

  for (const r of raw) {
    if (seenPorts.has(r.port)) continue;
    seenPorts.add(r.port);

    const procInfo = getProcessInfo(r.pid);
    const project = detectProject(procInfo.cwd);

    entries.push({
      port: r.port,
      pid: r.pid,
      protocol: r.protocol,
      address: r.address,
      processName: procInfo.name,
      command: procInfo.command,
      cwd: procInfo.cwd,
      projectName: project.name,
      projectType: project.type,
      memoryMB: procInfo.memoryMB,
      health: "checking",
    });
  }

  // Sort by port
  entries.sort((a, b) => a.port - b.port);
  return entries;
}

let httpCheckEnabled = false;

export function setHttpCheck(enabled: boolean): void {
  httpCheckEnabled = enabled;
}

export async function checkHealth(entry: PortEntry): Promise<"healthy" | "unhealthy" | "unknown"> {
  if (httpCheckEnabled) {
    // HTTP mode: try HTTP first, then fall back to TCP
    try {
      const ok = await httpCheck(entry.port, entry.address);
      return ok ? "healthy" : "unhealthy";
    } catch {
      // Fall back to TCP
      try {
        const ok = await tcpCheck(entry.port, entry.address);
        return ok ? "healthy" : "unhealthy";
      } catch {
        return "unknown";
      }
    }
  } else {
    // Default: TCP connect only (safe for all services)
    try {
      const ok = await tcpCheck(entry.port, entry.address);
      return ok ? "healthy" : "unknown"; // non-responding = neutral, not unhealthy
    } catch {
      return "unknown";
    }
  }
}

function httpCheck(port: number, address: string): Promise<boolean> {
  const host = address === "0.0.0.0" || address === "*" || address === "::" ? "127.0.0.1" : address;
  return new Promise((resolve) => {
    const req = http.get(`http://${host}:${port}/`, { timeout: 1500 }, (res) => {
      resolve(res.statusCode !== undefined && res.statusCode < 500);
    });
    req.on("error", () => resolve(false));
    req.on("timeout", () => { req.destroy(); resolve(false); });
  });
}

function tcpCheck(port: number, address: string): Promise<boolean> {
  const host = address === "0.0.0.0" || address === "*" || address === "::" ? "127.0.0.1" : address;
  return new Promise((resolve) => {
    const sock = net.createConnection({ host, port, timeout: 1000 });
    sock.on("connect", () => { sock.destroy(); resolve(true); });
    sock.on("error", () => resolve(false));
    sock.on("timeout", () => { sock.destroy(); resolve(false); });
  });
}

interface RawPort {
  port: number;
  pid: number;
  protocol: "tcp" | "udp";
  address: string;
}

function getRawPorts(): RawPort[] {
  if (isWindows) return getWindowsPorts();
  return getUnixPorts();
}

function getWindowsPorts(): RawPort[] {
  try {
    const output = execSync("netstat -ano -p TCP", { encoding: "utf-8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"] });
    const ports: RawPort[] = [];
    for (const line of output.split("\n")) {
      const match = line.trim().match(/^\s*(TCP|UDP)\s+([\d.]+|\[::[\d]*\]):(\d+)\s+[\d.:\[\]]+\s+LISTENING\s+(\d+)/);
      if (match) {
        const port = parseInt(match[3], 10);
        const pid = parseInt(match[4], 10);
        if (pid > 0 && port > 0) {
          ports.push({ port, pid, protocol: "tcp", address: match[2] });
        }
      }
    }
    if (debugMode) debugLog("Scanner: netstat succeeded, found " + ports.length + " ports");
    return ports;
  } catch (e: unknown) {
    if (debugMode) debugLog("Scanner: netstat failed: " + (e instanceof Error ? e.message : String(e)));
    return [];
  }
}

function getUnixPorts(): RawPort[] {
  // Try lsof first (macOS + Linux)
  try {
    const output = execSync("lsof -iTCP -sTCP:LISTEN -nP -F pcn 2>/dev/null", {
      encoding: "utf-8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"],
    });
    if (output.trim().length > 0) {
      const result = parseLsof(output);
      if (result.length > 0) {
        if (debugMode) debugLog("Scanner: lsof succeeded, found " + result.length + " ports");
        return result;
      }
    }
  } catch {
    if (debugMode) debugLog("Scanner: lsof failed or not available");
  }

  // Fall back to ss (Linux without lsof)
  try {
    const output = execSync("ss -tlnp 2>/dev/null", {
      encoding: "utf-8", timeout: 5000, stdio: ["ignore", "pipe", "ignore"],
    });
    if (output.trim().length > 0) {
      const result = parseSS(output);
      if (debugMode) debugLog("Scanner: ss succeeded, found " + result.length + " ports");
      return result;
    }
  } catch {
    if (debugMode) debugLog("Scanner: ss failed or not available");
  }

  if (debugMode) debugLog("Scanner: no Unix port scanner succeeded");
  return [];
}

function parseLsof(output: string): RawPort[] {
  const ports: RawPort[] = [];
  let currentPid = 0;
  for (const line of output.split("\n")) {
    if (line.startsWith("p")) currentPid = parseInt(line.slice(1), 10);
    if (line.startsWith("n")) {
      const match = line.match(/n([\d.*:]+):(\d+)/);
      if (match && currentPid > 0) {
        ports.push({
          port: parseInt(match[2], 10),
          pid: currentPid,
          protocol: "tcp",
          address: match[1],
        });
      }
    }
  }
  return ports;
}

function parseSS(output: string): RawPort[] {
  const ports: RawPort[] = [];
  for (const line of output.split("\n")) {
    const match = line.match(/([\d.*:]+):(\d+)\s+.*pid=(\d+)/);
    if (match) {
      ports.push({
        port: parseInt(match[2], 10),
        pid: parseInt(match[3], 10),
        protocol: "tcp",
        address: match[1],
      });
    }
  }
  return ports;
}

interface ProcessInfo {
  name: string;
  command: string;
  cwd: string;
  memoryMB: number;
}

function getProcessInfo(pid: number): ProcessInfo {
  const fallback: ProcessInfo = { name: `PID:${pid}`, command: "", cwd: "", memoryMB: 0 };
  if (isWindows) return getWindowsProcessInfo(pid, fallback);
  return getUnixProcessInfo(pid, fallback);
}

function getWindowsProcessInfo(pid: number, fallback: ProcessInfo): ProcessInfo {
  try {
    const output = execSync(
      `wmic process where ProcessId=${pid} get Name,CommandLine,WorkingSetSize /format:csv 2>nul`,
      { encoding: "utf-8", timeout: 3000, stdio: ["ignore", "pipe", "ignore"] }
    );
    for (const line of output.split("\n")) {
      const parts = line.split(",");
      if (parts.length >= 4) {
        const name = parts[2]?.trim() || fallback.name;
        // Skip CSV header row
        if (name === "Name" || !name) continue;
        const command = parts[1]?.trim() || "";
        const memBytes = parseInt(parts[3]?.trim() || "0", 10);

        // Derive CWD from the command line rather than executable path.
        // (Get-Process).Path returns the exe location, not the working directory.
        let cwd = "";
        cwd = cwdFromCommandLine(command);

        // If command line didn't yield a cwd, get the exe path as a last resort
        if (!cwd) {
          try {
            const exeOutput = execSync(
              `powershell -Command "[System.Diagnostics.Process]::GetProcessById(${pid}).MainModule.FileName"`,
              { encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"] }
            );
            const exePath = exeOutput.trim();
            if (exePath) cwd = path.dirname(exePath);
          } catch {}
        }

        return {
          name: cleanProcessName(name),
          command: command.slice(0, 200),
          cwd,
          memoryMB: Math.round(memBytes / 1024 / 1024),
        };
      }
    }
  } catch {}

  // Fallback: tasklist
  try {
    const output = execSync(`tasklist /FI "PID eq ${pid}" /FO CSV /NH`, {
      encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
    });
    const match = output.match(/"([^"]+)"/);
    if (match) fallback.name = cleanProcessName(match[1]);
  } catch {}

  return fallback;
}

/**
 * Attempt to extract a project working directory from a command line string.
 * For node processes, look for paths to .js/.ts files and use their directory.
 * For other processes, look for recognizable directory paths.
 */
function cwdFromCommandLine(cmdLine: string): string {
  if (!cmdLine) return "";

  // Match Windows absolute paths (e.g. C:\Users\...\server.js)
  const winPathMatches = cmdLine.match(/([A-Za-z]:\\[^\s"]+\.(js|ts|py|go|rb))/g);
  if (winPathMatches) {
    for (const p of winPathMatches) {
      const dir = path.dirname(p);
      if (fs.existsSync(dir)) return dir;
    }
  }

  // Match Unix-style paths that might appear in Git Bash / WSL
  const unixPathMatches = cmdLine.match(/(\/[^\s"]+\.(js|ts|py|go|rb))/g);
  if (unixPathMatches) {
    for (const p of unixPathMatches) {
      const dir = path.dirname(p);
      if (fs.existsSync(dir)) return dir;
    }
  }

  // Look for --config, --project, or similar flags pointing at a path
  const flagMatch = cmdLine.match(/(?:--config|--project|--cwd)[=\s]+["']?([A-Za-z]:\\[^\s"']+|\/[^\s"']+)/);
  if (flagMatch) {
    const dir = fs.existsSync(flagMatch[1]) && fs.statSync(flagMatch[1]).isDirectory()
      ? flagMatch[1]
      : path.dirname(flagMatch[1]);
    if (fs.existsSync(dir)) return dir;
  }

  return "";
}

function getUnixProcessInfo(pid: number, fallback: ProcessInfo): ProcessInfo {
  try {
    const output = execSync(`ps -p ${pid} -o comm=,rss=,args= 2>/dev/null`, {
      encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
    });
    const parts = output.trim().split(/\s+/);
    const name = parts[0] || fallback.name;
    const rss = parseInt(parts[1] || "0", 10);
    const args = parts.slice(2).join(" ");

    let cwd = "";
    try {
      cwd = fs.readlinkSync(`/proc/${pid}/cwd`);
    } catch {
      try {
        cwd = execSync(`lsof -p ${pid} -Fn 2>/dev/null | grep '^n/' | head -1`, {
          encoding: "utf-8", timeout: 2000, stdio: ["ignore", "pipe", "ignore"],
        }).trim().slice(1);
      } catch {}
    }

    return {
      name: cleanProcessName(name),
      command: args.slice(0, 100),
      cwd,
      memoryMB: Math.round(rss / 1024),
    };
  } catch {}
  return fallback;
}

interface ProjectInfo {
  name: string | null;
  type: string | null;
}

function detectProject(cwd: string): ProjectInfo {
  if (!cwd) return { name: null, type: null };

  // Walk up to find project root
  let dir = cwd;
  for (let i = 0; i < 5; i++) {
    // package.json
    const pkgPath = path.join(dir, "package.json");
    if (fs.existsSync(pkgPath)) {
      try {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, "utf-8"));
        return { name: pkg.name || path.basename(dir), type: "node" };
      } catch {
        return { name: path.basename(dir), type: "node" };
      }
    }

    // go.mod
    if (fs.existsSync(path.join(dir, "go.mod"))) {
      return { name: path.basename(dir), type: "go" };
    }

    // Cargo.toml
    if (fs.existsSync(path.join(dir, "Cargo.toml"))) {
      try {
        const cargo = fs.readFileSync(path.join(dir, "Cargo.toml"), "utf-8");
        const nameMatch = cargo.match(/name\s*=\s*"([^"]+)"/);
        return { name: nameMatch?.[1] || path.basename(dir), type: "rust" };
      } catch {
        return { name: path.basename(dir), type: "rust" };
      }
    }

    // pyproject.toml or setup.py
    if (fs.existsSync(path.join(dir, "pyproject.toml")) || fs.existsSync(path.join(dir, "setup.py"))) {
      return { name: path.basename(dir), type: "python" };
    }

    // docker-compose.yml
    if (fs.existsSync(path.join(dir, "docker-compose.yml")) || fs.existsSync(path.join(dir, "docker-compose.yaml"))) {
      return { name: path.basename(dir), type: "docker" };
    }

    const parent = path.dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }

  return { name: path.basename(cwd), type: null };
}

function cleanProcessName(name: string): string {
  return name
    .replace(/\.exe$/i, "")
    .replace(/\.app$/i, "")
    .replace(/\s+$/, "");
}

export function groupByProject(entries: PortEntry[]): ProjectGroup[] {
  const groups = new Map<string, PortEntry[]>();

  for (const entry of entries) {
    // Key by projectName + cwd to avoid merging unrelated repos with same package name
    const key = entry.projectName
      ? `${entry.projectName}::${entry.cwd || ""}`
      : entry.cwd || `standalone:${entry.port}`;
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(entry);
  }

  const result: ProjectGroup[] = [];
  for (const [key, services] of groups) {
    const healthy = services.filter(s => s.health === "healthy").length;
    const total = services.length;
    result.push({
      name: services[0].projectName || key,
      type: services[0].projectType,
      path: services[0].cwd,
      services,
      healthySummary: `${healthy}/${total} healthy`,
    });
  }

  return result.sort((a, b) => a.name.localeCompare(b.name));
}

export async function killProcess(pid: number): Promise<boolean> {
  try {
    if (isWindows) {
      execSync(`taskkill /PID ${pid} /F`, { stdio: ["ignore", "pipe", "ignore"], timeout: 3000 });
      return true;
    } else {
      process.kill(pid, "SIGTERM");
      // Wait 500ms and verify the process is actually gone
      await new Promise(resolve => setTimeout(resolve, 500));
      try {
        // signal 0 tests existence without sending a signal
        process.kill(pid, 0);
        // Process still exists -- try SIGKILL
        process.kill(pid, "SIGKILL");
        await new Promise(resolve => setTimeout(resolve, 300));
        try {
          process.kill(pid, 0);
          return false; // still alive
        } catch {
          return true; // gone after SIGKILL
        }
      } catch {
        return true; // gone after SIGTERM
      }
    }
  } catch {
    return false;
  }
}
