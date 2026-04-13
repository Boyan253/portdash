#!/usr/bin/env node

import { scanPorts, checkHealth, groupByProject, killProcess, setDebugMode, getDebugMessages, setHttpCheck, type PortEntry, type ProjectGroup } from "./scanner";
import { renderDashboard, renderOnce, setNoColor } from "./render";
import { execSync } from "child_process";

const args = process.argv.slice(2);
const isOnce = args.includes("--once") || args.includes("-1");
const isHelp = args.includes("--help") || args.includes("-h");
const isVersion = args.includes("--version") || args.includes("-v");
const isDebug = args.includes("--debug");
const isJson = args.includes("--json");
const isHttp = args.includes("--http");

// Detect NO_COLOR env var or non-TTY for disabling ANSI
const noColor = !!process.env.NO_COLOR || !process.stdout.isTTY;

if (isDebug) setDebugMode(true);
if (isHttp) setHttpCheck(true);
if (noColor || isJson) setNoColor(true);

if (isHelp) {
  console.log(`portdash — Project-aware localhost dashboard

Usage:
  portdash           Interactive TUI dashboard (live refresh)
  portdash --once    Print once and exit (non-interactive)
  portdash --json    Output as JSON and exit
  portdash --debug   Show diagnostic info about scanner methods
  portdash --http    Enable HTTP health checks (default: TCP only)
  portdash --help    Show this help
  portdash --version Show version

Environment:
  NO_COLOR           Disable ANSI colors when set

Interactive keys:
  ↑/↓    Select service
  k      Kill selected process
  o      Open port in browser
  r      Refresh now
  q      Quit`);
  process.exit(0);
}

if (isVersion) {
  console.log("portdash 0.1.0");
  process.exit(0);
}

async function runOnce() {
  const entries = await scanPorts();
  await Promise.all(entries.map(async (e) => {
    e.health = await checkHealth(e);
  }));
  const groups = groupByProject(entries);

  if (isJson) {
    // Machine-readable JSON output
    const jsonOutput = {
      groups: groups.map(g => ({
        name: g.name,
        type: g.type,
        path: g.path,
        healthySummary: g.healthySummary,
        services: g.services.map(s => ({
          port: s.port,
          pid: s.pid,
          protocol: s.protocol,
          address: s.address,
          processName: s.processName,
          command: s.command,
          cwd: s.cwd,
          projectName: s.projectName,
          projectType: s.projectType,
          memoryMB: s.memoryMB,
          health: s.health,
        })),
      })),
    };
    console.log(JSON.stringify(jsonOutput, null, 2));
  } else {
    console.log(renderOnce(groups, entries));
    if (entries.length === 0) {
      console.log("  No listening ports found. Use --debug for diagnostics.");
    }
  }

  if (isDebug) {
    const msgs = getDebugMessages();
    console.log("\n  [debug] Diagnostics:");
    if (msgs.length === 0) {
      console.log("  [debug] No diagnostic messages recorded.");
    } else {
      for (const m of msgs) console.log(`  [debug] ${m}`);
    }
  }
}

async function runInteractive() {
  let entries: PortEntry[] = [];
  let groups: ProjectGroup[] = [];
  let selectedIdx = 0;
  let running = true;
  let statusMsg = "";
  let refreshing = false;    // Issue 7: guard against overlapping refreshes
  let statusTimer: ReturnType<typeof setTimeout> | null = null; // Issue 10: prevent timer stacking

  // Enable raw mode for keyboard input
  if (!process.stdin.isTTY) {
    console.error("Error: portdash interactive mode requires a TTY. Use --once for non-interactive.");
    process.exit(1);
  }
  process.stdin.setRawMode(true);
  process.stdin.resume();
  process.stdin.setEncoding("utf-8");

  // Clear screen
  const clear = () => process.stdout.write("\x1b[2J\x1b[H");

  // Get flat list of entries for selection
  const getFlatEntries = (): PortEntry[] => {
    const flat: PortEntry[] = [];
    for (const g of groups) {
      for (const s of g.services) flat.push(s);
    }
    return flat;
  };

  const refresh = async () => {
    if (refreshing) return; // Issue 7: prevent overlapping refreshes
    refreshing = true;
    try {
      entries = await scanPorts();
      // Check health in parallel
      await Promise.all(entries.map(async (e) => {
        e.health = await checkHealth(e);
      }));
      groups = groupByProject(entries);
      if (selectedIdx >= entries.length) selectedIdx = Math.max(0, entries.length - 1);
      render();
    } finally {
      refreshing = false;
    }
  };

  const render = () => {
    clear();
    const flat = getFlatEntries();
    let output = renderDashboard(groups, selectedIdx, flat);
    if (statusMsg) {
      output += `\n  \x1b[33m${statusMsg}\x1b[0m\n`;
      // Issue 10: clear previous timeout before setting a new one
      if (statusTimer) clearTimeout(statusTimer);
      statusTimer = setTimeout(() => { statusMsg = ""; statusTimer = null; render(); }, 2000);
    }
    process.stdout.write(output);
  };

  // Handle keyboard input
  process.stdin.on("data", async (key: string) => {
    if (!running) return;
    const flat = getFlatEntries();

    switch (key) {
      case "q":
      case "\x03": // Ctrl+C
        running = false;
        process.stdin.setRawMode(false);
        clear();
        process.exit(0);
        break;

      case "\x1b[A": // Up arrow
        selectedIdx = Math.max(0, selectedIdx - 1);
        render();
        break;

      case "\x1b[B": // Down arrow
        selectedIdx = Math.min(flat.length - 1, selectedIdx + 1);
        render();
        break;

      case "k": // Kill
        if (flat[selectedIdx]) {
          const entry = flat[selectedIdx];
          const ok = await killProcess(entry.pid);
          statusMsg = ok
            ? `Killed ${entry.processName} (PID ${entry.pid}) on port ${entry.port}`
            : `Failed to kill PID ${entry.pid} (try with sudo)`;
          await refresh();
        }
        break;

      case "o": // Open in browser
        if (flat[selectedIdx]) {
          const port = flat[selectedIdx].port;
          const url = `http://localhost:${port}`;
          try {
            if (process.platform === "win32") {
              execSync(`start ${url}`, { stdio: "ignore" });
            } else if (process.platform === "darwin") {
              execSync(`open ${url}`, { stdio: "ignore" });
            } else {
              execSync(`xdg-open ${url}`, { stdio: "ignore" });
            }
            statusMsg = `Opened ${url}`;
          } catch {
            statusMsg = `Could not open ${url}`;
          }
          render();
        }
        break;

      case "r": // Refresh
        statusMsg = "Refreshing...";
        render();
        await refresh();
        break;
    }
  });

  // Initial load
  await refresh();

  // Auto-refresh every 5 seconds
  setInterval(async () => {
    if (running) await refresh();
  }, 5000);
}

if (isOnce || isJson) {
  runOnce().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
} else {
  runInteractive().catch((err) => {
    console.error(`Error: ${err.message}`);
    process.exit(1);
  });
}
