import { describe, expect, it } from 'vitest';
import { dialogCommands, pickFolder } from '../src/server/folderDialog';

describe('system folder dialog', () => {
  it('uses each platform’s own dialog', () => {
    expect(dialogCommands('darwin')[0][0]).toBe('osascript');
    expect(dialogCommands('darwin', '/Users/a/dev')[0][1].join(' ')).toContain('default location (POSIX file "/Users/a/dev")');
    expect(dialogCommands('win32')[0][0]).toBe('powershell.exe');
    expect(dialogCommands('linux').map(([cmd]) => cmd)).toEqual(['zenity', 'kdialog']);
  });

  it('returns the chosen folder, null on cancel, and unavailable when no dialog exists', async () => {
    const chosen = await pickFolder({ platform: 'darwin', run: async () => ({ code: 0, stdout: '/Users/a/dev/site/\n' }) });
    expect(chosen).toEqual({ path: '/Users/a/dev/site', available: true });
    const cancelled = await pickFolder({ platform: 'darwin', run: async () => ({ code: 1, stdout: '' }) });
    expect(cancelled).toEqual({ path: null, available: true });
    const tried: string[] = [];
    const fallback = await pickFolder({ platform: 'linux', run: async (cmd) => {
      tried.push(cmd);
      if (cmd === 'zenity') throw Object.assign(new Error('missing'), { code: 'ENOENT' });
      return { code: 0, stdout: '/home/a/site\n' };
    } });
    expect(tried).toEqual(['zenity', 'kdialog']);
    expect(fallback.path).toBe('/home/a/site');
    const none = await pickFolder({ platform: 'linux', run: async () => { throw new Error('missing'); } });
    expect(none).toEqual({ path: null, available: false });
  });
});
