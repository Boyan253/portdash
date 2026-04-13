#!/usr/bin/env node

import { scanPorts, checkHealth, groupByProject, killProcess, type PortEntry, type ProjectGroup } from "./scanner";
import { renderDashboard, renderOnce } from "./render";
import { execSync } from "child_process";

const args = process.argv.slice(2);
const isOnce = args.includes("--once") || args.includes("-1");
const isHelp = args.includes("--help") || args.includes("-h");
const isVersion = args.includes("--version") || args.includes("-v");

if (isHelp) {
  console.log(`portdash — Project-aware localhost dashboard

Usage:
  portdash           Interactive TUI dashboard (live refresh)
  portdash --once    Print once and exit (non-interactive)
  portdash --help    Show this help
  portdash --version Show version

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
  console.log(renderOnce(groups, entries));
}

async function runInteractive() {
  let entries: PortEntry[] = [];
  let groups: ProjectGroup[] = [];
  let selectedIdx = 0;
  let running = true;
  let statusMsg = "";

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
    entries = await scanPorts();
    // Check health in parallel
    await Promise.all(entries.map(async (e) => {
      e.health = await checkHealth(e);
    }));
    groups = groupByProject(entries);
    if (selectedIdx >= entries.length) selectedIdx = Math.max(0, entries.length - 1);
    render();
  };

  const render = () => {
    clear();
    const flat = getFlatEntries();
    let output = renderDashboard(groups, selectedIdx, flat);
    if (statusMsg) {
      output += `\n  \x1b[33m${statusMsg}\x1b[0m\n`;
      setTimeout(() => { statusMsg = ""; render(); }, 2000);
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
          const ok = killProcess(entry.pid);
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

if (isOnce) {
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
