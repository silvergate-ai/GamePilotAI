import { spawn } from 'node:child_process';

/**
 * Sample CPU/working set for a process tree on Windows via PowerShell.
 * @param {number} pid
 * @param {number} intervalMs
 * @param {number} samples
 */
/**
 * Sample aggregate working set for processes whose name contains match (e.g. chrome).
 * @param {string} nameMatch
 * @param {number} intervalMs
 * @param {number} samples
 */
export async function sampleProcessMetricsByName(nameMatch, intervalMs = 1000, samples = 5) {
  if (process.platform !== 'win32') {
    return { supported: false, samples: [], note: 'non-windows' };
  }

  const psScript = `
$match = '${nameMatch}'
$results = @()
1..${samples} | ForEach-Object {
  $procs = Get-Process | Where-Object { $_.ProcessName -like "*$match*" -and $_.Id -ne $PID }
  $ws = ($procs | Measure-Object -Property WorkingSet64 -Sum).Sum
  $results += [pscustomobject]@{
    ts = (Get-Date).ToString('o')
    workingSetMB = [math]::Round($ws / 1MB, 2)
    processCount = $procs.Count
  }
  Start-Sleep -Milliseconds ${intervalMs}
}
$results | ConvertTo-Json -Compress
`;

  return new Promise((resolve) => {
    const proc = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    proc.stdout.on('data', (d) => { out += d.toString(); });
    proc.on('close', () => {
      try {
        const parsed = JSON.parse(out.trim() || '[]');
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const ws = arr.map((s) => s.workingSetMB).filter((n) => typeof n === 'number');
        resolve({
          supported: true,
          match: nameMatch,
          samples: arr,
          workingSetMB: {
            min: ws.length ? Math.min(...ws) : null,
            max: ws.length ? Math.max(...ws) : null,
            avg: ws.length ? Math.round((ws.reduce((a, b) => a + b, 0) / ws.length) * 100) / 100 : null,
          },
          note: 'Aggregate of all matching processes; includes other Chrome instances if open.',
        });
      } catch {
        resolve({ supported: true, samples: [], raw: out.slice(0, 500) });
      }
    });
  });
}

/** @deprecated Use sampleProcessMetricsByName — Playwright no longer exposes browser.process() */
export async function sampleProcessMetrics(pid, intervalMs = 1000, samples = 5) {
  if (process.platform !== 'win32') {
    return { supported: false, samples: [] };
  }

  const psScript = `
$pidRoot = ${pid}
$results = @()
1..${samples} | ForEach-Object {
  $procs = Get-CimInstance Win32_Process | Where-Object {
    $_.ProcessId -eq $pidRoot -or $_.ParentProcessId -eq $pidRoot
  }
  $ws = ($procs | Measure-Object -Property WorkingSetSize -Sum).Sum
  $cpu = ($procs | Measure-Object -Property KernelModeTime,UserModeTime -Sum -ErrorAction SilentlyContinue)
  $results += [pscustomobject]@{
    ts = (Get-Date).ToString('o')
    workingSetMB = [math]::Round($ws / 1MB, 2)
    processCount = $procs.Count
  }
  Start-Sleep -Milliseconds ${intervalMs}
}
$results | ConvertTo-Json -Compress
`;

  return new Promise((resolve) => {
    const proc = spawn('powershell.exe', ['-NoProfile', '-Command', psScript], {
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let out = '';
    proc.stdout.on('data', (d) => { out += d.toString(); });
    proc.on('close', () => {
      try {
        const parsed = JSON.parse(out.trim() || '[]');
        const arr = Array.isArray(parsed) ? parsed : [parsed];
        const ws = arr.map((s) => s.workingSetMB).filter((n) => typeof n === 'number');
        resolve({
          supported: true,
          samples: arr,
          workingSetMB: {
            min: ws.length ? Math.min(...ws) : null,
            max: ws.length ? Math.max(...ws) : null,
            avg: ws.length ? Math.round((ws.reduce((a, b) => a + b, 0) / ws.length) * 100) / 100 : null,
          },
        });
      } catch {
        resolve({ supported: true, samples: [], raw: out.slice(0, 500) });
      }
    });
  });
}