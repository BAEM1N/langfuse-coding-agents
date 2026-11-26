import { spawn, spawnSync } from 'node:child_process';
import { createInterface } from 'node:readline';

const sandboxDocs = 'https://learn.chatgpt.com/docs/windows/windows-sandbox';
const discoverCodex = `
$package = Get-AppxPackage -Name OpenAI.Codex -ErrorAction SilentlyContinue
if ($package) {
  $desktop = Join-Path $package.InstallLocation 'app/resources/codex.exe'
  if (Test-Path -LiteralPath $desktop -PathType Leaf) {
    [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
    $desktop
    exit
  }
}
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding
(Get-Command codex.exe -CommandType Application -ErrorAction SilentlyContinue | Select-Object -First 1).Source
`;

export function probeCodexMxc() {
  const discovery = spawnSync('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', discoverCodex], {
    encoding: 'utf8', timeout: 15000, windowsHide: true,
  });
  const executable = discovery.stdout?.trim();
  if (discovery.status !== 0 || !executable) {
    throw Error('--codex-mxc needs Codex Desktop or a recent codex.exe. ' + sandboxDocs);
  }

  const probe = spawnSync(executable, [
    '-c', 'windows.sandbox="mxc"', 'sandbox', '--include-managed-config',
    '--permission-profile', ':workspace', '--', 'cmd.exe', '/d', '/c', 'echo MXC_OK',
  ], { encoding: 'utf8', timeout: 30000, windowsHide: true });
  if (probe.status !== 0 || !probe.stdout?.split(/\r?\n/).some(line => line.trim() === 'MXC_OK')) {
    const reason = probe.error?.message || probe.stderr?.trim();
    throw Error(`Codex MXC probe failed. Codex settings were not changed. ${sandboxDocs}${reason ? '\n' + reason : ''}`);
  }
  return executable;
}

export async function saveCodexMxc(executable, filePath) {
  // Let Codex edit its TOML so inline tables, comments, and unrelated keys are preserved.
  const child = spawn(executable, ['app-server', '--stdio'], {
    stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true,
  });
  const lines = createInterface({ input: child.stdout });
  try {
    await new Promise((resolve, reject) => {
      const timeout = setTimeout(() => reject(Error('Timed out opening the Codex config writer')), 15000);
      const finish = (error) => {
        clearTimeout(timeout);
        if (error) reject(error); else resolve();
      };
      const send = (message) => child.stdin.write(JSON.stringify({ jsonrpc: '2.0', ...message }) + '\n');
      child.once('error', finish);
      child.stdin.once('error', finish);
      lines.once('close', () => finish(Error('Codex config writer closed before acknowledging the change')));
      lines.on('line', line => {
        let response;
        try { response = JSON.parse(line); } catch { return; }
        if (response.id !== 1 && response.id !== 2) return;
        if (response.error) return finish(Error(`Codex config writer: ${response.error.message}`));
        if (response.id === 2) return finish();
        send({ method: 'initialized' });
        send({
          id: 2, method: 'config/value/write',
          params: { keyPath: 'windows.sandbox', value: 'mxc', mergeStrategy: 'upsert', filePath },
        });
      });
      send({
        id: 1, method: 'initialize',
        params: { clientInfo: { name: 'langfuse-coding-agents-setup', version: '1.0.0' }, capabilities: null },
      });
    });
  } finally {
    lines.close();
    child.stdin.end();
    child.kill();
  }
}
