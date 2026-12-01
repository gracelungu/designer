import { useCallback, useEffect, useState, useSyncExternalStore } from 'react';
import type { BranchInfo, BranchList } from '../../shared/protocol';
import { api, socket } from '../api';
import type { SyncController } from '../sync/controller';

type Result = { ok: boolean; message: string; url?: string };

function when(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m}m ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h}h ago`;
  const d = Math.round(h / 24);
  return d < 30 ? `${d}d ago` : new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

const PR_LABEL = { open: 'Open', draft: 'Draft', merged: 'Merged', closed: 'Closed' } as const;

/**
 * The repo's Git branches in designer terms, and the way canvas work gets back into the repo:
 * 1. Claude turns canvas changes into a code change you review, 2. it goes up on a branch as a pull request.
 * Teammates' branches and their pull requests are listed below; switching to one shows its design and code.
 */
export function BranchesPanel({ project, sync, onReviewChanges, onPullRequest, onToast, flushCanvas, afterSwitch }: {
  project?: string;
  sync: SyncController;
  onReviewChanges: () => void;
  onPullRequest: () => void;
  onToast: (t: { text: string; url?: string }) => void;
  flushCanvas: () => Promise<void>;
  afterSwitch: () => Promise<void>;
}) {
  const [list, setList] = useState<BranchList>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState('');
  const [naming, setNaming] = useState<string>();
  const [filter, setFilter] = useState('');
  useSyncExternalStore((fn) => sync.on(fn), sync.snapshotVersion);
  const pending = sync.pending().length;
  const jobs = sync.active();
  const reviewing = jobs.find((j) => j.status === 'review');
  const running = jobs.find((j) => j.status === 'running');

  const load = useCallback(() => {
    if (!project) return;
    api<BranchList>('/api/branches').then((x) => (setList(x), setError('')), (e: Error) => setError(e.message));
  }, [project]);
  useEffect(load, [load]);
  useEffect(() => {
    const off = socket.on((m) => (m.type === 'project' || (m.type === 'sync' && m.job.status === 'kept') || (m.type === 'item' && m.item.kind === 'result') ? load() : undefined));
    return () => void off();
  }, [load]);

  const act = async (label: string, path: string, body: unknown, switched = false) => {
    setBusy(label);
    try {
      await flushCanvas();
      const r = await api<Result>(path, body);
      onToast({ text: r.message, url: r.url });
      if (switched && r.ok) await afterSwitch();
    } catch (e) {
      onToast({ text: (e as Error).message });
    } finally {
      setBusy('');
      load();
    }
  };

  if (!project) return <div className="empty">Import a repository to see its branches.</div>;
  if (error) return <div className="scroll"><div className="error-box" style={{ margin: 12 }}>{error}</div></div>;
  if (!list) return <div className="empty">Reading branches…</div>;

  const current = list.branches.find((b) => b.current);
  const onBase = list.current === list.base;
  const query = filter.trim().toLowerCase();
  const others = list.branches.filter((b) => !b.current && (!query || b.name.toLowerCase().includes(query) || b.title.toLowerCase().includes(query)));

  return (
    <div className="scroll branches-panel" data-canvas-keys="off">
      <div className="branch-current">
        <div className="branch-current-name">
          <BranchIcon />
          <strong title={list.current ?? ''}>{list.current ?? 'No branch'}</strong>
          {current?.pr && <PrBadge pr={current.pr} />}
        </div>
        <div className="faint">
          {[list.changed ? `${list.changed} unsaved file${list.changed === 1 ? '' : 's'}` : 'No unsaved files',
            list.unpushed ? `${list.unpushed} to push` : '',
            list.incoming ? `${list.incoming} new from the team` : '',
            !onBase && current ? `${current.ahead} ahead of ${list.base}` : ''].filter(Boolean).join(' · ')}
        </div>
        <div className="branch-row-actions">
          {list.remote && <button className="btn small" disabled={!!busy} onClick={() => void act('latest', '/api/git/latest', {}, true)}>{busy === 'latest' ? 'Getting…' : `Get latest${list.incoming ? ` (${list.incoming})` : ''}`}</button>}
          <button className="btn small" disabled={!!busy} onClick={() => setNaming(naming === undefined ? '' : undefined)}>New branch</button>
        </div>
        {naming !== undefined && (
          <form className="component-controls branch-new" onSubmit={(e) => {
            e.preventDefault();
            if (naming.trim()) void act('create', '/api/variations/create', { name: naming.trim() }).then(() => setNaming(undefined));
          }}>
            <input className="input" autoFocus aria-label="Branch name" placeholder="e.g. Denser pricing cards" value={naming} onChange={(e) => setNaming(e.target.value)} />
            <button className="btn small primary" disabled={!naming.trim() || !!busy}>Create</button>
          </form>
        )}
      </div>

      <section className="send-flow" aria-label="Send to repository">
        <h3 className="comp-section">Send to repository</h3>
        <ol className="send-steps">
          <li className={reviewing || running ? 'on' : pending ? 'on' : 'faint'}>
            <span className="send-num">1</span>
            <div>
              <strong>Turn canvas changes into code</strong>
              <div className="faint">
                {running ? 'Claude is writing the code change…'
                  : reviewing ? 'A code change is ready for you to review.'
                    : pending ? `${pending} changed layer${pending === 1 ? '' : 's'} not in the code yet. Claude edits the files, you review the diff.`
                      : 'Edit a component’s props or a linked layer on the canvas and it shows up here.'}
              </div>
              {(pending > 0 || reviewing || running) && (
                <button className="btn small primary" onClick={onReviewChanges}>{reviewing ? 'Review code change' : running ? 'Show progress' : `Send ${pending} to code`}</button>
              )}
            </div>
          </li>
          <li className={list.changed || list.unpushed || !onBase ? 'on' : 'faint'}>
            <span className="send-num">2</span>
            <div>
              <strong>Open a pull request</strong>
              <div className="faint">
                {!list.remote ? 'This repo has no GitHub remote yet, so changes stay on this computer.'
                  : current?.pr && current.pr.state !== 'merged' && current.pr.state !== 'closed' ? `Pull request #${current.pr.number} is ${PR_LABEL[current.pr.state].toLowerCase()}. New changes are added to it.`
                    : onBase ? `Your changes go on a new branch, so ${list.base} stays as it is.`
                      : `Commits ${list.current} and pushes it for review.`}
              </div>
              {list.remote && (
                <button className="btn small" disabled={!list.changed && !list.unpushed && onBase} onClick={onPullRequest}>
                  {current?.pr && current.pr.state === 'open' ? 'Push to pull request' : 'Create pull request'}
                </button>
              )}
            </div>
          </li>
        </ol>
      </section>

      <div className="branch-list-head">
        <h3 className="comp-section">Branches</h3>
        <span className="faint">{list.branches.length}</span>
      </div>
      {list.branches.length > 6 && (
        <div className="component-controls"><input className="input" aria-label="Search branches" placeholder="Search branches" value={filter} onChange={(e) => setFilter(e.target.value)} /></div>
      )}
      {!list.pullRequests.available && list.remote && <div className="hint">{list.pullRequests.reason}</div>}
      <ul className="branch-list" aria-label="Branches">
        {others.map((b) => <BranchRow key={b.name} b={b} base={list.base} busy={!!busy} onSwitch={() => void act(b.name, '/api/variations/switch', { name: b.name }, true)} onMerge={() => void act(b.name, '/api/variations/merge', { name: b.name }, true)} />)}
        {!others.length && <li className="hint">{query ? 'No matching branches.' : 'No other branches yet.'}</li>}
      </ul>
    </div>
  );
}

function BranchRow({ b, base, busy, onSwitch, onMerge }: { b: BranchInfo; base: string; busy: boolean; onSwitch: () => void; onMerge: () => void }) {
  return (
    <li className="branch-item">
      <div className="branch-item-top">
        <BranchIcon />
        <span className="branch-name" title={b.name}>{b.name}</span>
        {b.name === base && <span className="branch-tag">main</span>}
        {!b.local && <span className="branch-tag" title="Only on the team’s copy so far">team</span>}
        {b.pr && <PrBadge pr={b.pr} />}
      </div>
      <div className="faint branch-sub" title={b.title}>{b.title}</div>
      <div className="branch-meta faint">
        {b.name !== base && <span>{b.ahead} ahead · {b.behind} behind</span>}
        {b.author && <span>{b.author}</span>}
        <span>{when(b.updated)}</span>
      </div>
      <div className="branch-row-actions">
        <button className="btn small" disabled={busy} onClick={onSwitch}>Switch</button>
        {b.local && b.ahead > 0 && b.name !== base && <button className="btn small ghost" disabled={busy} onClick={onMerge}>Merge into current</button>}
      </div>
    </li>
  );
}

function PrBadge({ pr }: { pr: NonNullable<BranchInfo['pr']> }) {
  const open = (e: React.MouseEvent) => {
    if (!window.designerNative) return;
    e.preventDefault();
    void window.designerNative.openExternal(pr.url);
  };
  return (
    <a className={`pr-badge ${pr.state}`} href={pr.url} target="_blank" rel="noreferrer" onClick={open} title={pr.title}>
      #{pr.number} {PR_LABEL[pr.state]}
    </a>
  );
}

const BranchIcon = () => (
  <svg className="branch-icon" width="14" height="14" viewBox="0 0 16 16" aria-hidden="true">
    <circle cx="4.5" cy="3.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="4.5" cy="12.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <circle cx="11.5" cy="5.5" r="1.6" fill="none" stroke="currentColor" strokeWidth="1.2" />
    <path d="M4.5 5.1v5.8M11.5 7.1c0 2.4-3 2.2-6.2 4" fill="none" stroke="currentColor" strokeWidth="1.2" />
  </svg>
);
