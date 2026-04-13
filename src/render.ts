import { PortEntry, ProjectGroup } from "./scanner";

let _noColor = false;

export function setNoColor(enabled: boolean): void {
  _noColor = enabled;
}

// Strip ANSI escape codes from a string
function stripAnsi(s: string): string {
  return s.replace(/\x1b\[[0-9;]*m/g, "");
}

// ANSI color codes (return empty strings when color is disabled)
function getColors() {
  if (_noColor) {
    return {
      reset: "", bold: "", dim: "", red: "", green: "", yellow: "",
      blue: "", magenta: "", cyan: "", white: "", gray: "", bgBlue: "",
    };
  }
  return {
    reset: "\x1b[0m",
    bold: "\x1b[1m",
    dim: "\x1b[2m",
    red: "\x1b[31m",
    green: "\x1b[32m",
    yellow: "\x1b[33m",
    blue: "\x1b[34m",
    magenta: "\x1b[35m",
    cyan: "\x1b[36m",
    white: "\x1b[37m",
    gray: "\x1b[90m",
    bgBlue: "\x1b[44m",
  };
}

function getHealthIcons() {
  const c = getColors();
  return {
    healthy: `${c.green}●${c.reset}`,
    unhealthy: `${c.red}●${c.reset}`,
    unknown: `${c.gray}○${c.reset}`,
    checking: `${c.yellow}◌${c.reset}`,
  } as Record<string, string>;
}

function getTypeIcons() {
  const c = getColors();
  return {
    node: `${c.green}JS${c.reset}`,
    go: `${c.cyan}Go${c.reset}`,
    rust: `${c.red}Rs${c.reset}`,
    python: `${c.yellow}Py${c.reset}`,
    docker: `${c.blue}🐳${c.reset}`,
  } as Record<string, string>;
}

export function renderDashboard(groups: ProjectGroup[], selectedIdx: number, flatEntries: PortEntry[]): string {
  const c = getColors();
  const HEALTH_ICONS = getHealthIcons();
  const TYPE_ICONS = getTypeIcons();
  const lines: string[] = [];
  const width = Math.min(process.stdout.columns || 120, 140);

  // Header
  lines.push("");
  lines.push(`  ${c.bold}${c.cyan}portdash${c.reset} ${c.dim}— localhost mission control${c.reset}`);
  lines.push("");

  if (groups.length === 0) {
    lines.push(`  ${c.dim}No listening ports found. Use --debug for diagnostics.${c.reset}`);
    lines.push("");
    lines.push(`  ${c.dim}Press${c.reset} r ${c.dim}to refresh,${c.reset} q ${c.dim}to quit${c.reset}`);
    return lines.join("\n");
  }

  // Project groups
  let globalIdx = 0;
  for (const group of groups) {
    const typeIcon = group.type ? (TYPE_ICONS[group.type] || group.type) : `${c.gray}--${c.reset}`;
    const healthyCount = group.services.filter(s => s.health === "healthy").length;
    const total = group.services.length;
    const healthColor = healthyCount === total ? c.green : healthyCount === 0 ? c.red : c.yellow;

    lines.push(`  ${c.bold}${group.name}${c.reset} ${typeIcon} ${healthColor}${healthyCount}/${total} healthy${c.reset} ${c.dim}${group.path ? shortenPath(group.path) : ""}${c.reset}`);

    // Table header
    lines.push(`  ${c.dim}${"─".repeat(Math.min(width - 4, 110))}${c.reset}`);
    lines.push(`  ${c.dim}  PORT   PID     PROCESS          MEM     HEALTH${c.reset}`);

    for (const svc of group.services) {
      const isSelected = globalIdx === selectedIdx;
      const prefix = isSelected ? `${c.bgBlue}${c.white}▸ ` : "  ";
      const suffix = isSelected ? c.reset : "";

      const port = String(svc.port).padEnd(6);
      const pid = String(svc.pid).padEnd(7);
      const name = svc.processName.slice(0, 16).padEnd(16);
      const mem = svc.memoryMB > 0 ? `${svc.memoryMB}MB`.padEnd(7) : `${c.dim}--${c.reset}`.padEnd(7 + (_noColor ? 0 : 9)); // account for ANSI
      const health = HEALTH_ICONS[svc.health] || HEALTH_ICONS.unknown;

      lines.push(`${prefix} ${port} ${pid} ${name} ${mem} ${health}${suffix}`);
      globalIdx++;
    }
    lines.push("");
  }

  // Footer
  lines.push(`  ${c.dim}${"─".repeat(Math.min(width - 4, 110))}${c.reset}`);
  lines.push(`  ${c.dim}↑↓${c.reset} select  ${c.dim}k${c.reset} kill  ${c.dim}o${c.reset} open in browser  ${c.dim}r${c.reset} refresh  ${c.dim}q${c.reset} quit`);
  lines.push("");

  return lines.join("\n");
}

export function renderOnce(groups: ProjectGroup[], entries: PortEntry[]): string {
  const c = getColors();
  const HEALTH_ICONS = getHealthIcons();
  const TYPE_ICONS = getTypeIcons();
  const lines: string[] = [];

  lines.push("");
  lines.push(`  ${c.bold}${c.cyan}portdash${c.reset} ${c.dim}— localhost services${c.reset}`);
  lines.push("");

  if (entries.length === 0) {
    lines.push(`  ${c.dim}No listening ports found.${c.reset}`);
    return lines.join("\n");
  }

  for (const group of groups) {
    const healthyCount = group.services.filter(s => s.health === "healthy").length;
    const total = group.services.length;
    const healthColor = healthyCount === total ? c.green : healthyCount === 0 ? c.red : c.yellow;
    const typeIcon = group.type ? (TYPE_ICONS[group.type] || group.type) : "";

    lines.push(`  ${c.bold}${group.name}${c.reset} ${typeIcon} ${healthColor}${healthyCount}/${total}${c.reset}`);

    for (const svc of group.services) {
      const health = HEALTH_ICONS[svc.health] || HEALTH_ICONS.unknown;
      lines.push(`    ${health} :${svc.port} ${c.dim}${svc.processName}${c.reset} (PID ${svc.pid})${svc.memoryMB > 0 ? ` ${svc.memoryMB}MB` : ""}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function shortenPath(p: string): string {
  const home = process.env.HOME || process.env.USERPROFILE || "";
  if (home && p.startsWith(home)) {
    return "~" + p.slice(home.length).replace(/\\/g, "/");
  }
  return p.replace(/\\/g, "/");
}
