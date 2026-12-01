/**
 * Keeps small secrets (the Figma personal access token) out of plain files where the computer
 * offers something better: the macOS Keychain, the Linux Secret Service (secret-tool), or
 * Electron's safeStorage. Only when none of those is there does it fall back to a file that only
 * this user can read. The secret never goes on a command line, where other processes could see it.
 */
import { execFile, spawn } from 'node:child_process';
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';

export type SecretBackend = 'keychain' | 'secret-service' | 'safe-storage' | 'file';

const SERVICE = 'Designer';

function run(cmd: string, args: string[], input?: string): Promise<{ code: number; out: string }> {
  return new Promise((done) => {
    const p = spawn(cmd, args, { stdio: ['pipe', 'pipe', 'ignore'] });
    let out = '';
    p.stdout.on('data', (d: Buffer) => (out += d.toString()));
    p.on('error', () => done({ code: -1, out: '' }));
    p.on('close', (code) => done({ code: code ?? -1, out }));
    p.stdin.end(input ?? '');
  });
}

const has = (cmd: string) => new Promise<boolean>((ok) => execFile('which', [cmd], (e) => ok(!e)));

async function safeStorage(): Promise<{ encryptString(s: string): Buffer; decryptString(b: Buffer): string } | null> {
  if (!process.versions.electron) return null;
  try {
    const e = (await import('electron')) as unknown as { safeStorage?: { isEncryptionAvailable(): boolean; encryptString(s: string): Buffer; decryptString(b: Buffer): string } };
    return e.safeStorage?.isEncryptionAvailable() ? e.safeStorage : null;
  } catch {
    return null;
  }
}

/** Which store this computer offers. DESIGNER_SECRET_STORE=file forces the file (tests). */
export async function secretBackend(): Promise<SecretBackend> {
  if (process.env.DESIGNER_SECRET_STORE === 'file') return 'file';
  if (process.platform === 'darwin' && (await has('security'))) return 'keychain';
  if (process.platform === 'linux' && (await has('secret-tool'))) {
    // secret-tool exists but may have no running keyring (e.g. a headless machine): check it answers.
    const probe = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', '__probe__']);
    if (probe.code === 0 || probe.code === 1) return 'secret-service';
  }
  if (await safeStorage()) return 'safe-storage';
  return 'file';
}

const fileFor = (dir: string, name: string, enc = false) => join(dir, `${name}${enc ? '.enc' : '.secret'}`);

/** Stores a secret and says where it went. `dir` is where a file fallback lives. */
export async function setSecret(dir: string, name: string, value: string): Promise<SecretBackend> {
  const backend = await secretBackend();
  if (backend === 'keychain') {
    // `security -i` reads the command from stdin, so the token isn't in the process list.
    const quoted = `"${value.replace(/(["\\])/g, '\\$1')}"`;
    const r = await run('security', ['-i'], `add-generic-password -U -s ${SERVICE} -a ${name} -w ${quoted}\n`);
    if (r.code === 0) return backend;
  }
  if (backend === 'secret-service') {
    const r = await run('secret-tool', ['store', `--label=${SERVICE} ${name}`, 'service', SERVICE, 'account', name], value);
    if (r.code === 0) return backend;
  }
  const ss = await safeStorage();
  await mkdir(dir, { recursive: true });
  if (ss) {
    await writeFile(fileFor(dir, name, true), ss.encryptString(value), { mode: 0o600 });
    return 'safe-storage';
  }
  const f = fileFor(dir, name);
  await writeFile(f, value, { mode: 0o600 });
  await chmod(f, 0o600).catch(() => undefined);
  return 'file';
}

export async function getSecret(dir: string, name: string, backend: SecretBackend): Promise<string | undefined> {
  if (backend === 'keychain') {
    const r = await run('security', ['find-generic-password', '-s', SERVICE, '-a', name, '-w']);
    return r.code === 0 ? r.out.replace(/\n$/, '') || undefined : undefined;
  }
  if (backend === 'secret-service') {
    const r = await run('secret-tool', ['lookup', 'service', SERVICE, 'account', name]);
    return r.code === 0 ? r.out || undefined : undefined;
  }
  if (backend === 'safe-storage') {
    const ss = await safeStorage();
    const buf = await readFile(fileFor(dir, name, true)).catch(() => null);
    return ss && buf ? ss.decryptString(buf) : undefined;
  }
  return (await readFile(fileFor(dir, name), 'utf8').catch(() => '')) || undefined;
}

/** Removes the secret from every place it could be. */
export async function deleteSecret(dir: string, name: string) {
  if (process.platform === 'darwin') await run('security', ['delete-generic-password', '-s', SERVICE, '-a', name]);
  if (process.platform === 'linux') await run('secret-tool', ['clear', 'service', SERVICE, 'account', name]);
  await rm(fileFor(dir, name), { force: true });
  await rm(fileFor(dir, name, true), { force: true });
}

