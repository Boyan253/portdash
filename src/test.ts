/**
 * Parser tests for portdash using hardcoded output samples.
 * Run: npx tsc && node dist/test.js
 */

import { groupByProject, type PortEntry } from "./scanner";

let passed = 0;
let failed = 0;

function assert(condition: boolean, msg: string): void {
  if (condition) {
    passed++;
    console.log(`  PASS: ${msg}`);
  } else {
    failed++;
    console.error(`  FAIL: ${msg}`);
  }
}

function assertEqual<T>(actual: T, expected: T, msg: string): void {
  if (actual === expected) {
    passed++;
    console.log(`  PASS: ${msg}`);
  } else {
    failed++;
    console.error(`  FAIL: ${msg} — expected ${JSON.stringify(expected)}, got ${JSON.stringify(actual)}`);
  }
}

// ── Windows netstat parsing ──────────────────────────────────────────────

function testWindowsNetstatParsing(): void {
  console.log("\n[Windows netstat parsing]");

  const sampleOutput = `
Active Connections

  Proto  Local Address          Foreign Address        State           PID
  TCP    0.0.0.0:135            0.0.0.0:0              LISTENING       1064
  TCP    0.0.0.0:3000           0.0.0.0:0              LISTENING       12340
  TCP    0.0.0.0:5432           0.0.0.0:0              LISTENING       5678
  TCP    127.0.0.1:8080         0.0.0.0:0              LISTENING       9999
  TCP    [::]:443               [::]:0                 LISTENING       4
  TCP    0.0.0.0:49152          0.0.0.0:0              ESTABLISHED     1234
`;

  // Use the same regex as getWindowsPorts
  const ports: Array<{ port: number; pid: number; address: string }> = [];
  for (const line of sampleOutput.split("\n")) {
    const match = line.trim().match(/^\s*(TCP|UDP)\s+([\d.]+|\[::[\d]*\]):(\d+)\s+[\d.:\[\]]+\s+LISTENING\s+(\d+)/);
    if (match) {
      const port = parseInt(match[3], 10);
      const pid = parseInt(match[4], 10);
      if (pid > 0 && port > 0) {
        ports.push({ port, pid, address: match[2] });
      }
    }
  }

  assertEqual(ports.length, 5, "Should find 5 LISTENING ports (skip ESTABLISHED)");
  assertEqual(ports[0].port, 135, "First port is 135");
  assertEqual(ports[0].pid, 1064, "First PID is 1064");
  assertEqual(ports[1].port, 3000, "Second port is 3000");
  assertEqual(ports[2].port, 5432, "Third port is 5432");
  assertEqual(ports[3].port, 8080, "Fourth port is 8080");
  assertEqual(ports[3].address, "127.0.0.1", "Localhost address parsed correctly");
  assertEqual(ports[4].port, 443, "IPv6 [::]:443 port parsed");
  assertEqual(ports[4].pid, 4, "IPv6 [::]:443 PID is 4");
}

// ── lsof parsing ─────────────────────────────────────────────────────────

function testLsofParsing(): void {
  console.log("\n[lsof parsing]");

  const sampleOutput = `p1234
cnode
n127.0.0.1:3000
p5678
cpostgres
n*:5432
p9999
cgo-server
n[::1]:8080
`;

  // Use the same logic as parseLsof
  const ports: Array<{ port: number; pid: number; address: string }> = [];
  let currentPid = 0;
  for (const line of sampleOutput.split("\n")) {
    if (line.startsWith("p")) currentPid = parseInt(line.slice(1), 10);
    if (line.startsWith("n")) {
      const match = line.match(/n([\d.*:[\]]+):(\d+)/);
      if (match && currentPid > 0) {
        ports.push({
          port: parseInt(match[2], 10),
          pid: currentPid,
          address: match[1],
        });
      }
    }
  }

  assertEqual(ports.length, 3, "Should find 3 ports from lsof output");
  assertEqual(ports[0].port, 3000, "First port is 3000");
  assertEqual(ports[0].pid, 1234, "First PID is 1234");
  assertEqual(ports[0].address, "127.0.0.1", "First address is 127.0.0.1");
  assertEqual(ports[1].port, 5432, "Second port is 5432");
  assertEqual(ports[1].pid, 5678, "Second PID is 5678");
  assertEqual(ports[1].address, "*", "Wildcard address parsed");
  assertEqual(ports[2].port, 8080, "Third port is 8080");
  assertEqual(ports[2].pid, 9999, "Third PID is 9999");
}

// ── ss parsing ───────────────────────────────────────────────────────────

function testSSParsing(): void {
  console.log("\n[ss parsing]");

  const sampleOutput = `State      Recv-Q Send-Q  Local Address:Port   Peer Address:Port
LISTEN     0      128     0.0.0.0:3000          0.0.0.0:*     users:(("node",pid=1234,fd=18))
LISTEN     0      128     127.0.0.1:5432        0.0.0.0:*     users:(("postgres",pid=5678,fd=5))
LISTEN     0      128     *:8080                *:*            users:(("java",pid=9999,fd=12))
`;

  // Use the same regex as parseSS
  const ports: Array<{ port: number; pid: number; address: string }> = [];
  for (const line of sampleOutput.split("\n")) {
    const match = line.match(/([\d.*:]+):(\d+)\s+.*pid=(\d+)/);
    if (match) {
      ports.push({
        port: parseInt(match[2], 10),
        pid: parseInt(match[3], 10),
        address: match[1],
      });
    }
  }

  assertEqual(ports.length, 3, "Should find 3 ports from ss output");
  assertEqual(ports[0].port, 3000, "First port is 3000");
  assertEqual(ports[0].pid, 1234, "First PID is 1234");
  assertEqual(ports[1].port, 5432, "Second port is 5432");
  assertEqual(ports[1].pid, 5678, "Second PID is 5678");
  assertEqual(ports[2].port, 8080, "Third port is 8080");
  assertEqual(ports[2].pid, 9999, "Third PID is 9999");
}

// ── Project detection ────────────────────────────────────────────────────

function testProjectDetection(): void {
  console.log("\n[Project detection via groupByProject]");

  const entries: PortEntry[] = [
    makeEntry({ port: 3000, pid: 100, projectName: "my-app", projectType: "node", cwd: "/home/user/my-app" }),
    makeEntry({ port: 3001, pid: 101, projectName: "my-app", projectType: "node", cwd: "/home/user/my-app" }),
    makeEntry({ port: 5432, pid: 200, projectName: "postgres", projectType: null, cwd: "/usr/lib/postgresql" }),
    makeEntry({ port: 8080, pid: 300, projectName: null, projectType: null, cwd: "" }),
  ];

  const groups = groupByProject(entries);

  assert(groups.length >= 3, "Should have at least 3 groups (my-app, postgres, standalone)");

  const myAppGroup = groups.find(g => g.name === "my-app");
  assert(!!myAppGroup, "my-app group exists");
  assertEqual(myAppGroup?.services.length, 2, "my-app group has 2 services");
}

// ── groupByProject collision avoidance ──────────────────────────────────

function testGroupByProjectCollision(): void {
  console.log("\n[groupByProject collision avoidance]");

  // Two different projects with the same package name but different cwds
  const entries: PortEntry[] = [
    makeEntry({ port: 3000, pid: 100, projectName: "my-app", cwd: "/home/user/project-a" }),
    makeEntry({ port: 3001, pid: 101, projectName: "my-app", cwd: "/home/user/project-b" }),
  ];

  const groups = groupByProject(entries);
  assertEqual(groups.length, 2, "Same project name with different cwds should create 2 separate groups");
}

// ── Helpers ──────────────────────────────────────────────────────────────

function makeEntry(overrides: Partial<PortEntry>): PortEntry {
  return {
    port: 0,
    pid: 0,
    protocol: "tcp",
    address: "0.0.0.0",
    processName: "test",
    command: "",
    cwd: "",
    projectName: null,
    projectType: null,
    memoryMB: 0,
    health: "unknown",
    ...overrides,
  };
}

// ── Run all tests ────────────────────────────────────────────────────────

console.log("portdash test suite");
console.log("=".repeat(50));

testWindowsNetstatParsing();
testLsofParsing();
testSSParsing();
testProjectDetection();
testGroupByProjectCollision();

console.log("\n" + "=".repeat(50));
console.log(`Results: ${passed} passed, ${failed} failed, ${passed + failed} total`);
if (failed > 0) {
  process.exit(1);
} else {
  console.log("All tests passed!");
}
