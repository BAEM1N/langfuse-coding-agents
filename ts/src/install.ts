import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { agentHome } from './core/config.ts';
import type { AgentName } from './core/types.ts';

/** Events registered per agent. Pre/PostToolUse are deliberately not used:
 *  tool calls are reconstructed from the transcript at turn end. */
export const HOOK_EVENTS: Record<AgentName, string[]> = {
  claude: ['Stop', 'Notification'],
  codex: ['UserPromptSubmit', 'PermissionRequest', 'Stop'],
};

const MARKERS = ['langfuse_hook', 'langfuse-agent-hooks'];

export function installRoot(): string {
  return process.env.LANGFUSE_AGENT_HOOKS_HOME || join(homedir(), '.local', 'share', 'langfuse-agent-hooks');
}

export function packageRoot(): string {
  return resolve(dirname(fileURLToPath(import.meta.url)), '..');
}

const fwd = (p: string) => p.replace(/\\/g, '/');
const psQuote = (value: string) => `'${value.replaceAll("'", "''")}'`;

function isOurs(entry: unknown): boolean {
  const s = JSON.stringify(entry);
  return MARKERS.some((m) => s.includes(m));
}

function readJson(path: string): any {
  if (!existsSync(path)) return {};
  const text = readFileSync(path, 'utf8').replace(/^﻿/, '');
  return text.trim() ? JSON.parse(text) : {};
}

function backup(path: string): void {
  if (!existsSync(path)) return;
  const stamp = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 14);
  copyFileSync(path, `${path}.bak-${stamp}`);
}

/** Remove our entries from every event; add fresh ones for `events`. Returns the new hooks object. */
export function mergeHooks(hooks: Record<string, unknown[]>, events: string[], entry: unknown): Record<string, unknown[]> {
  const out: Record<string, unknown[]> = {};
  const serializedEntry = JSON.stringify(entry);
  for (const [ev, list] of Object.entries(hooks ?? {})) {
    const kept = (Array.isArray(list) ? list : []).filter((e) => !isOurs(e) && JSON.stringify(e) !== serializedEntry);
    if (kept.length) out[ev] = kept;
  }
  for (const ev of events) out[ev] = [...(out[ev] ?? []), entry];
  return out;
}

export interface InstallPlan {
  agent: AgentName | 'antigravity' | 'copilot';
  file: string;
  before: unknown;
  after: unknown;
}

export function planCopilotInstall(cliPath: string, nodePath = process.execPath): InstallPlan {
  const file = join(agentHome('copilot'), 'hooks', 'langfuse-agent-hooks.json');
  const bashQuote = (value: string) => "'" + value.replaceAll("'", "'\\''") + "'";
  const handler = { type: 'command', timeoutSec: 25,
    bash: `${bashQuote(nodePath)} ${bashQuote(cliPath)} copilot-hook`,
    powershell: `& ${psQuote(nodePath)} ${psQuote(cliPath)} copilot-hook` };
  return { agent: 'copilot', file, before: readJson(file), after: { version: 1, hooks: { agentStop: [handler] } } };
}

export function planInstall(agent: AgentName, cliPath: string, nodePath = process.execPath, remove = false): InstallPlan {
  const home = agentHome(agent);
  if (agent === 'claude') {
    const file = join(home, 'settings.json');
    const before = readJson(file);
    const entry = {
      hooks: [{ type: 'command', command: fwd(nodePath), args: [fwd(cliPath), 'hook', 'claude'], timeout: 30 }],
    };
    const hooks = mergeHooks(before.hooks ?? {}, remove ? [] : HOOK_EVENTS.claude, entry);
    const after = { ...before, hooks };
    if (!Object.keys(hooks).length) delete (after as any).hooks;
    return { agent, file, before, after };
  }
  const file = join(home, 'hooks.json');
  const before = readJson(file);
  const command = process.platform === 'win32'
    ? `& ${psQuote(nodePath)} ${psQuote(cliPath)} hook codex`
    : `"${nodePath}" "${cliPath}" hook codex`;
  const entry = { hooks: [{ type: 'command', command }] };
  const after = { ...before, hooks: mergeHooks(before.hooks ?? {}, remove ? [] : HOOK_EVENTS.codex, entry) };
  return { agent, file, before, after };
}

export function planAntigravityInstall(cliPath: string, nodePath = process.execPath, remove = false): InstallPlan {
  const file = join(homedir(), '.gemini', 'config', 'hooks.json');
  const before = readJson(file);
  const after = { ...before };
  const name = 'langfuse-agent-hooks';
  if (remove) {
    delete after[name];
  } else {
    const command = (phase: string) => ({
      type: 'command',
      command: `"${nodePath}" "${cliPath}" antigravity-hook ${phase}`,
      timeout: phase === 'Stop' ? 25 : 5,
    });
    after[name] = {
      ...before[name],
      PreToolUse: [{ matcher: '.*', hooks: [command('PreToolUse')] }],
      PostToolUse: [{ matcher: '.*', hooks: [command('PostToolUse')] }],
      PreInvocation: [command('PreInvocation')],
      PostInvocation: [command('PostInvocation')],
      Stop: [command('Stop')],
    };
  }
  return { agent: 'antigravity', file, before, after };
}

export function applyPlan(plan: InstallPlan): void {
  mkdirSync(dirname(plan.file), { recursive: true });
  backup(plan.file);
  writeFileSync(plan.file, `${JSON.stringify(plan.after, null, 2)}\n`);
}

/** Copy this package to a stable location so hooks survive moving/deleting the repo. */
export function deployPackage(): string {
  const src = packageRoot();
  const dst = installRoot();
  if (resolve(src) !== resolve(dst)) {
    mkdirSync(dst, { recursive: true });
    cpSync(join(src, 'src'), join(dst, 'src'), { recursive: true, force: true });
    copyFileSync(join(src, 'package.json'), join(dst, 'package.json'));
  }
  return join(dst, 'src', 'cli.ts');
}
