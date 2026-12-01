// Git branches as the Branches panel shows them: every branch here and on the team's copy, how far each
// is from the main branch, and the pull request that goes with it (from GitHub through gh, when available).
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import type { BranchInfo, BranchList, PullRequestInfo } from '../shared/protocol.js';
import { gitStatus } from './project.js';
import { defaultBranch, parseGitHubRemote } from './share.js';

const run = promisify(execFile);
const US = '\x1f';
const HIDDEN = new Set(['HEAD', 'designer-screenshots']);

async function git(cwd: string, args: string[]) {
  const { stdout } = await run('git', args, { cwd, timeout: 60000, maxBuffer: 10 * 1024 * 1024 });
  return stdout;
}

/** `git for-each-ref` lines as name, date, subject, author. */
export function parseRefs(out: string) {
  return out.split('\n').filter(Boolean).map((line) => {
    const [name, date, title, author, symref, head] = line.split(US);
    return { name, updated: Number(date) * 1000, title, author, symref: !!symref, head: head === '*' };
  });
}

/** `gh pr list --json number,title,url,state,isDraft,headRefName`: the newest pull request per branch. */
export function parsePulls(json: string): Map<string, PullRequestInfo> {
  const out = new Map<string, PullRequestInfo>();
  let list: unknown;
  try { list = JSON.parse(json); } catch { return out; }
  if (!Array.isArray(list)) return out;
  for (const raw of list) {
    const pr = raw as { number?: number; title?: string; url?: string; state?: string; isDraft?: boolean; headRefName?: string };
    if (!pr.headRefName || typeof pr.number !== 'number' || out.has(pr.headRefName)) continue;
    const state = pr.state === 'MERGED' ? 'merged' : pr.state === 'CLOSED' ? 'closed' : pr.isDraft ? 'draft' : 'open';
    out.set(pr.headRefName, { number: pr.number, title: pr.title ?? '', url: pr.url ?? '', state });
  }
  return out;
}

async function counts(cwd: string, base: string, ref: string) {
  const out = await git(cwd, ['rev-list', '--left-right', '--count', `${base}...${ref}`]).catch(() => '');
  const [behind, ahead] = out.trim().split(/\s+/).map(Number);
  return { ahead: ahead || 0, behind: behind || 0 };
}

export async function listBranches(cwd: string, opts: { gh?: string; limit?: number } = {}): Promise<BranchList> {
  const st = await gitStatus(cwd);
  if (!st.isRepo) throw new Error('This folder is not a git repository yet. Ask Claude in the chat to "start version history here".');
  const base = st.remote ? await defaultBranch(cwd) : (st.branch ?? 'main');
  const format = `--format=%(refname:short)${US}%(committerdate:unix)${US}%(subject)${US}%(authorname)${US}%(symref)${US}%(HEAD)`;
  const locals = parseRefs(await git(cwd, ['for-each-ref', 'refs/heads', format]).catch(() => ''));
  const remotes = parseRefs(await git(cwd, ['for-each-ref', 'refs/remotes/origin', format.replace('%(refname:short)', '%(refname:strip=3)')]).catch(() => ''))
    .filter((r) => !r.symref && !HIDDEN.has(r.name));
  const byName = new Map<string, BranchInfo>();
  for (const r of locals) {
    if (HIDDEN.has(r.name)) continue;
    byName.set(r.name, { name: r.name, current: r.head, local: true, remote: false, ahead: 0, behind: 0, updated: r.updated, title: r.title, author: r.author });
  }
  for (const r of remotes) {
    const known = byName.get(r.name);
    if (known) known.remote = true;
    else byName.set(r.name, { name: r.name, current: false, local: false, remote: true, ahead: 0, behind: 0, updated: r.updated, title: r.title, author: r.author });
  }
  const baseRef = st.remote && remotes.some((r) => r.name === base) ? `refs/remotes/origin/${base}` : `refs/heads/${base}`;
  const branches = [...byName.values()]
    .sort((a, b) => (a.name === base ? -1 : b.name === base ? 1 : a.current ? -1 : b.current ? 1 : b.updated - a.updated))
    .slice(0, opts.limit ?? 40);
  await Promise.all(branches.map(async (b) => {
    if (b.name === base) return;
    Object.assign(b, await counts(cwd, baseRef, b.local ? `refs/heads/${b.name}` : `refs/remotes/origin/${b.name}`));
  }));

  let pullRequests: BranchList['pullRequests'] = { available: false, reason: 'Pull requests show for GitHub projects.' };
  // The configured URL, not get-url's: insteadOf rewrites can hide that origin is GitHub.
  const configured = (await git(cwd, ['config', '--get', 'remote.origin.url']).catch(() => '')).trim();
  if (st.remote && parseGitHubRemote(configured || st.remote)) {
    try {
      const { stdout } = await run(opts.gh ?? 'gh', ['pr', 'list', '--state', 'all', '--limit', '100', '--json', 'number,title,url,state,isDraft,headRefName'], { cwd, timeout: 20000 });
      const pulls = parsePulls(stdout);
      for (const b of branches) b.pr = pulls.get(b.name);
      pullRequests = { available: true };
    } catch {
      pullRequests = { available: false, reason: 'Sign in to the GitHub CLI (gh auth login) to see pull requests here.' };
    }
  }
  return { current: st.branch ?? null, base, changed: st.changed.length, unpushed: st.ahead, incoming: st.behind, remote: st.remote, pullRequests, branches };
}
