# portdash

**Project-aware localhost dashboard — see what's running, which project owns it, and kill it with one key.**

<p align="center">
  <img src="demo.svg" alt="portdash demo" width="800">
</p>

Every developer runs 3-10 services locally. portdash shows them all in one view, grouped by project, with health status. No more `lsof | grep | awk | xargs`. No more mystery ports.

If this helps you, a star would mean a lot :)

## Install

```bash
npm install -g portdash
```

Or use directly:

```bash
npx portdash
```

## Usage

```bash
# Interactive TUI dashboard (live refresh every 5s)
portdash

# Print once and exit (scriptable, CI-friendly)
portdash --once
```

## What You Get

```
  portdash — localhost mission control

  payments-api  JS  2/3 healthy  ~/work/payments-api
  ─────────────────────────────────────────────────
    PORT   PID     PROCESS          MEM     HEALTH
  ▸ 3000   12345   node             45MB    ●
    5432   67890   postgres         120MB   ●
    6379   11111   redis-server     8MB     ○

  frontend  JS  1/1 healthy  ~/work/frontend
  ─────────────────────────────────────────────────
    PORT   PID     PROCESS          MEM     HEALTH
    3001   22222   node             62MB    ●

  ↑↓ select  k kill  o open in browser  r refresh  q quit
```

## The Killer Feature: Project Awareness

Unlike port scanners that just list ports, portdash **groups services by project**:

- Auto-detects project from process working directory
- Reads `package.json`, `go.mod`, `Cargo.toml`, `pyproject.toml`
- Shows project-level health rollup (`2/3 healthy`)
- Works with Node.js, Go, Rust, Python, and Docker Compose projects

## How It Works

1. **Scan** — Discovers all TCP listeners via `netstat` (Windows) or `lsof`/`ss` (macOS/Linux)
2. **Identify** — Gets process name, PID, memory, and working directory
3. **Detect** — Walks up from process `cwd` to find project root and type
4. **Group** — Clusters services by project
5. **Health** — Checks each port with HTTP then TCP fallback
6. **Render** — Beautiful TUI with keyboard controls

## Interactive Keys

| Key | Action |
|-----|--------|
| `↑` `↓` | Select service |
| `k` | Kill selected process |
| `o` | Open port in browser |
| `r` | Refresh now |
| `q` | Quit |

## Options

| Flag | Description |
|------|-------------|
| `--once`, `-1` | Print once and exit (non-interactive) |
| `--help`, `-h` | Show help |
| `--version`, `-v` | Show version |

## Supported Platforms

- Windows (via `netstat` + `wmic`)
- macOS (via `lsof`)
- Linux (via `lsof` or `ss`)

## Philosophy

- **Zero config** — just run `portdash`
- **Project-first** — group by project, not by port
- **Fast** — scans in under 2 seconds
- **Minimal** — zero runtime dependencies beyond Node.js

## Contributing

```bash
git clone https://github.com/Boyan253/portdash.git
cd portdash
npm install
npm run build
node dist/index.js --once
```

## License

MIT
