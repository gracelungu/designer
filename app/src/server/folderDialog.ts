// The system's own folder dialog (Finder on macOS, Explorer on Windows, GTK or KDE on Linux), opened by the
// local server for Designer running in a browser. The desktop app uses Electron's dialog instead.
import { execFile } from 'node:child_process';

export interface FolderPick {
  /** The chosen folder, or null when the dialog was cancelled. */
  path: string | null;
  /** False when this computer has no dialog Designer can open (for example a Linux server without zenity). */
  available: boolean;
}

type Runner = (cmd: string, args: string[]) => Promise<{ code: number; stdout: string }>;

const runner: Runner = (cmd, args) => new Promise((done, fail) => {
  execFile(cmd, args, { timeout: 15 * 60_000, windowsHide: true }, (error, stdout) => {
    const e = error as (NodeJS.ErrnoException & { code?: number | string }) | null;
    if (e && e.code === 'ENOENT') fail(e);
    else done({ code: e ? (typeof e.code === 'number' ? e.code : 1) : 0, stdout: String(stdout) });
  });
});

const PROMPT = 'Choose the repository folder to import';

/** The commands to try, in order, on a platform. */
export function dialogCommands(platform: NodeJS.Platform, start?: string): [string, string[]][] {
  if (platform === 'darwin') {
    const at = start ? ` default location (POSIX file ${JSON.stringify(start)})` : '';
    // Asked of the frontmost app (the browser), so the dialog opens in front of Designer.
    return [['osascript', ['-e', 'tell application (path to frontmost application as text)', '-e', `POSIX path of (choose folder with prompt ${JSON.stringify(PROMPT)}${at})`, '-e', 'end tell']]];
  }
  if (platform === 'win32') {
    const script = [
      'Add-Type -AssemblyName System.Windows.Forms',
      '$d = New-Object System.Windows.Forms.FolderBrowserDialog',
      `$d.Description = '${PROMPT}'`,
      '$d.UseDescriptionForTitle = $true',
      ...(start ? [`$d.SelectedPath = '${start.replace(/'/g, "''")}'`] : []),
      '$owner = New-Object System.Windows.Forms.Form -Property @{TopMost = $true}',
      "if ($d.ShowDialog($owner) -eq 'OK') { [Console]::Out.Write($d.SelectedPath) } else { exit 1 }",
    ].join('; ');
    return [['powershell.exe', ['-NoProfile', '-STA', '-Command', script]]];
  }
  return [
    ['zenity', ['--file-selection', '--directory', `--title=${PROMPT}`, ...(start ? [`--filename=${start.replace(/\/?$/, '/')}`] : [])]],
    ['kdialog', ['--getexistingdirectory', start ?? '.', '--title', PROMPT]],
  ];
}

export async function pickFolder(opts: { platform?: NodeJS.Platform; start?: string; run?: Runner } = {}): Promise<FolderPick> {
  const run = opts.run ?? runner;
  for (const [cmd, args] of dialogCommands(opts.platform ?? process.platform, opts.start)) {
    let result;
    try {
      result = await run(cmd, args);
    } catch {
      continue; // Not installed here: try the next one.
    }
    const path = result.stdout.trim().replace(/(.)[\\/]$/, '$1');
    return { path: result.code === 0 && path ? path : null, available: true };
  }
  return { path: null, available: false };
}
