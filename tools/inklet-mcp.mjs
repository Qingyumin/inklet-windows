#!/usr/bin/env node
/**
 * Inklet MCP Server & CLI Wrapper (`inklet-mcp.mjs`)
 * -------------------------------------------------
 * Bridges Model Context Protocol (MCP stdio JSON-RPC 2.0) clients
 * (Claude Desktop, Cursor, VS Code Copilot, DeepSeek Harness)
 * directly to `Inklet.exe --mcp` or executes headless CLI subcommands.
 *
 * Usage in MCP client config:
 * {
 *   "mcpServers": {
 *     "inklet": {
 *       "command": "node",
 *       "args": ["<path-to>/tools/inklet-mcp.mjs"]
 *     }
 *   }
 * }
 *
 * Or directly via native executable (zero Node dependency):
 * {
 *   "mcpServers": {
 *     "inklet": {
 *       "command": "<path-to>/Inklet.exe",
 *       "args": ["--mcp"]
 *     }
 *   }
 * }
 */

import { spawn } from 'node:child_process';
import { existsSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');

function resolveInkletExe() {
  if (process.env.INKLET_EXE && existsSync(process.env.INKLET_EXE)) {
    return path.resolve(process.env.INKLET_EXE);
  }
  const siblingExe = path.join(__dirname, 'Inklet.exe');
  if (existsSync(siblingExe)) return siblingExe;
  const releaseRoot = path.join(root, 'release');
  if (existsSync(releaseRoot)) {
    const dirs = readdirSync(releaseRoot)
      .filter(name => /^Inklet-\d+\.\d+\.\d+$/.test(name))
      .sort((a, b) => b.localeCompare(a, 'en', { numeric: true }));
    for (const dir of dirs) {
      const cliCandidate = path.join(releaseRoot, dir, 'inklet-cli.exe');
      if (existsSync(cliCandidate)) return cliCandidate;
      const candidate = path.join(releaseRoot, dir, 'Inklet.exe');
      if (existsSync(candidate)) return candidate;
    }
    const defaultCli = path.join(releaseRoot, 'Inklet', 'inklet-cli.exe');
    if (existsSync(defaultCli)) return defaultCli;
    const defaultExe = path.join(releaseRoot, 'Inklet', 'Inklet.exe');
    if (existsSync(defaultExe)) return defaultExe;
  }
  throw new Error('Could not locate Inklet.exe in release/ directory.');
}

const exe = resolveInkletExe();
const userArgs = process.argv.slice(2);
const forwardArgs = userArgs.length === 0 ? ['--mcp'] : userArgs;

const child = spawn(exe, forwardArgs, {
  stdio: ['pipe', 'pipe', 'pipe'],
  windowsHide: true,
});

process.stdin.pipe(child.stdin);
child.stdout.pipe(process.stdout);
child.stderr.pipe(process.stderr);

child.on('exit', code => {
  process.exit(code ?? 0);
});
