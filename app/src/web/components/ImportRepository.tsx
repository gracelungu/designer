import { useEffect, useMemo, useRef, useState } from 'react';
import type { ComponentEntry, ProjectInfo, RecentProject, StorybookPlan } from '../../shared/protocol';
import { api, chooseFolder, socket } from '../api';
import { ProjectScan } from './ComponentsPanel';
import { ProjectPicker } from './ProjectPicker';
import { pickCheckComponent } from '../canvas/drop';

type Step = 'projects' | 'folder' | 'how' | 'relay' | 'place' | 'check';
type Failure = { id: string; name: string; error: string };
/** The component Designer puts on the board while setting up, to show that rendering works. */
export type SetupCheck = { state: 'running'; name: string } | { state: 'ok' | 'failed'; name: string; id?: string; error?: string; storybook?: boolean };

const STEPS: { id: Step; label: string }[] = [
  { id: 'folder', label: 'Choose folder' },
  { id: 'how', label: 'Storybook or Claude' },
  { id: 'relay', label: 'Set up rendering' },
  { id: 'place', label: 'Components on the canvas' },
  { id: 'check', label: 'Check they render' },
];

function ago(t: number) {
  const m = Math.round((Date.now() - t) / 60000);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 60);
  if (h < 24) return `${h} h ago`;
  return new Date(t).toLocaleDateString([], { month: 'short', day: 'numeric' });
}

/**
 * Projects and "Import repository" in one place. Importing is three steps: pick the repo's folder; the local
 * Claude Code reads it and saves a component relay in the repo (.designer/components.json) that says how each
 * component mounts; then every component goes onto a Components page, live, with its props editable.
 */
export function ImportRepository({ home, project, start, demo, onOpen, onPlace, check, toRelay, onAskFix, onSetupCheck, onClose }: {
  home: string;
  project: ProjectInfo | null;
  start: 'projects' | 'folder';
  /** Opens Designer's demo project instead. */
  demo?: () => Promise<void>;
  onOpen: (path: string, rescan: boolean) => Promise<ProjectInfo>;
  onPlace: (components: ComponentEntry[], opts: { storybook: boolean }) => Promise<{ ids: string[]; viaStorybook: number } | void>;
  /** Waits until each placed component rendered or failed. */
  check?: (ids: string[]) => Promise<{ ok: string[]; failed: Failure[] }>;
  /** Switches a component that failed in Storybook to the relay. */
  toRelay?: (id: string) => boolean;
  /** Asks Claude to look into components that don't render. */
  onAskFix?: (failed: Failure[]) => void;
  /** Puts one component on the board in the background and reports whether it rendered. */
  onSetupCheck?: (components: ComponentEntry[], opts: { storybook: boolean }) => Promise<SetupCheck | undefined>;
  onClose: () => void;
}) {
  const [step, setStep] = useState<Step>(start);
  const [recent, setRecent] = useState<RecentProject[]>();
  const [target, setTarget] = useState<string>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const advanced = useRef(false);
  const [picking, setPicking] = useState<'idle' | 'open' | 'unavailable'>('idle');
  const pickRun = useRef(0);
  const [plan, setPlan] = useState<StorybookPlan>();
  const [result, setResult] = useState<{ total: number; ok: number; viaStorybook: number; fellBack: number; failed: Failure[] }>();
  /** Stories found in the opened repo: when there are some, Designer recommends rendering from Storybook. */
  const [stories, setStories] = useState(0);
  const [claudeOnly, setClaudeOnly] = useState(false);
  const [setupCheck, setSetupCheck] = useState<SetupCheck>();
  const checked = useRef<string | undefined>(undefined);
  const [sentFix, setSentFix] = useState<Set<string>>(new Set());

  useEffect(() => {
    void api<RecentProject[]>('/api/projects/recent').then(setRecent, () => setRecent([]));
  }, []);

  const opened = project && target && project.path === target ? project : undefined;
  const catalog = opened?.catalog;

  useEffect(() => {
    const off = socket.on((m) => {
      if (m.type === 'storybook-plan' && m.path === target) setPlan(m.plan);
    });
    return () => void off();
  }, [target]);

  // Claude finished (or the repo already had a relay) and Storybook is up or ruled out: place the components.
  useEffect(() => {
    if (step !== 'relay' || !opened || advanced.current || !plan || plan.state === 'starting') return;
    if (catalog?.state === 'ready' || catalog?.state === 'local') {
      advanced.current = true;
      setStep('place');
    }
  }, [step, opened, catalog, plan]);

  const open = async (path: string, rescan = false) => {
    setError('');
    setBusy(true);
    try {
      advanced.current = false;
      const info = await onOpen(path, rescan);
      setTarget(info.path);
      setPlan(undefined);
      setClaudeOnly(false);
      setSetupCheck(undefined);
      checked.current = undefined;
      const found = info.stories.reduce((n, e) => n + e.stories.length, 0);
      setStories(found);
      // A repo with Storybook gets the choice, Storybook recommended. Claude reads the repo either way.
      if (found > 0) setStep('how');
      else withStorybook();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  /** Storybook first: the repo's own running one, its own script, or Storybook's CLI; else the relay. */
  const withStorybook = () => {
    setClaudeOnly(false);
    void api<StorybookPlan>('/api/storybook/prepare', {}).then(setPlan, (e: Error) => setPlan({ state: 'failed', stories: 0, detail: e.message }));
    setStep('relay');
  };
  /** Claude works out how every component renders by itself; Storybook stays off. */
  const letClaude = () => {
    setClaudeOnly(true);
    setPlan({ state: 'none', stories });
    setStep('relay');
  };
  // Choosing a folder opens the system's own folder window; the in-app list is only a fallback.
  const pick = async () => {
    const run = ++pickRun.current;
    setError('');
    setPicking('open');
    try {
      const r = await chooseFolder();
      if (run !== pickRun.current) return;
      if (!r.available) return setPicking('unavailable');
      setPicking('idle');
      if (r.path) await open(r.path);
      else if (start === 'folder') onClose();
      else setStep('projects');
    } catch (e) {
      if (run !== pickRun.current) return;
      setPicking('idle');
      setError((e as Error).message);
    }
  };
  const asked = useRef(false);
  useEffect(() => {
    if (step !== 'folder') {
      asked.current = false;
      return;
    }
    if (asked.current) return;
    asked.current = true;
    void pick();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);
  const leaveFolder = () => {
    pickRun.current++;
    setPicking('idle');
    if (start === 'projects') setStep('projects');
    else onClose();
  };

  // Setup check: as soon as the components are known, one goes on the board in the background and stays there,
  // so the person sees that rendering works (or that it needs Claude) before placing the rest.
  useEffect(() => {
    if (step !== 'place' || !opened || !onSetupCheck || checked.current === opened.path) return;
    const storybook = plan?.state === 'running';
    const pickOne = pickCheckComponent(opened.components, storybook);
    if (!pickOne) return;
    checked.current = opened.path;
    setSetupCheck({ state: 'running', name: pickOne.name });
    void onSetupCheck([pickOne], { storybook }).then(
      (r) => setSetupCheck(r),
      (e: Error) => setSetupCheck({ state: 'failed', name: pickOne.name, error: e.message }),
    );
  }, [step, opened, plan, onSetupCheck]);

  const groups = useMemo(() => {
    const map = new Map<string, ComponentEntry[]>();
    for (const c of opened?.components ?? []) {
      const g = c.group || 'Components';
      if (!map.has(g)) map.set(g, []);
      map.get(g)!.push(c);
    }
    return [...map].sort(([a], [b]) => a.localeCompare(b));
  }, [opened?.components]);
  const chosen = groups.filter(([g]) => !skipped.has(g)).flatMap(([, list]) => list);

  const place = async () => {
    setBusy(true);
    setError('');
    try {
      const placed = await onPlace(chosen, { storybook: plan?.state === 'running' });
      if (!placed || !check) return onClose();
      setStep('check');
      setResult(undefined);
      let first = await check(placed.ids);
      // Anything that didn't load from Storybook gets a second try through the relay.
      const retry = first.failed.filter((f) => toRelay?.(f.id));
      if (retry.length) {
        const again = await check(retry.map((f) => f.id));
        first = { ok: [...first.ok, ...again.ok], failed: [...first.failed.filter((f) => !retry.some((r) => r.id === f.id)), ...again.failed] };
      }
      setResult({ total: placed.ids.length, ok: first.ok.length, viaStorybook: placed.viaStorybook - retry.length, fellBack: retry.length, failed: first.failed });
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const steps = STEPS.filter((s) => s.id !== 'how' || stories > 0);
  const stepIndex = steps.findIndex((s) => s.id === step);
  const ask = (key: string, failed: Failure[]) => {
    onAskFix?.(failed);
    setSentFix(new Set(sentFix).add(key));
  };

  return (
    <div className="modal-back" onClick={busy ? undefined : onClose}>
      <div className="modal import-repo" role="dialog" aria-label={step === 'projects' ? 'Projects' : 'Import repository'} onClick={(e) => e.stopPropagation()} data-canvas-keys="off">
        {step === 'projects' ? (
          <>
            <div className="import-head">
              <h3>Projects</h3>
              <button className="btn primary" onClick={() => setStep('folder')}>Import repository</button>
            </div>
            <p>Import a repository to see its components on the canvas, edit their props, and send changes back as a branch and pull request.</p>
            {!recent && <div className="hint">Loading projects…</div>}
            {demo && <div className="actions" style={{ justifyContent: 'flex-start', marginTop: 0 }}><button className="btn small" disabled={busy} onClick={() => void (async () => { setBusy(true); try { await demo(); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } })()}>Open the demo project</button></div>}
            {recent && !recent.length && (
              <button className="import-empty" onClick={() => setStep('folder')}>
                <strong>No projects yet</strong>
                <span>Choose a repository folder on this computer to get started.</span>
              </button>
            )}
            {!!recent?.length && (
              <ul className="recent-projects" aria-label="Recent projects">
                {recent.map((r) => (
                  <li key={r.path}>
                    <button disabled={busy} onClick={() => void open(r.path)} aria-current={project?.path === r.path ? 'true' : undefined}>
                      <span className="recent-icon" aria-hidden="true">{r.name.slice(0, 1).toUpperCase()}</span>
                      <span className="recent-text">
                        <strong>{r.name}</strong>
                        <span className="mono faint">{r.path}</span>
                      </span>
                      <span className="recent-meta">
                        {r.relay ? <span className="relay-pill">Relay ready</span> : <span className="faint">Needs setup</span>}
                        <span className="faint">{ago(r.openedAt)}</span>
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            )}
          </>
        ) : (
          <>
            <h3>Import repository</h3>
            <ol className="import-steps" aria-label="Import steps">
              {steps.map((s, i) => (
                <li key={s.id} className={i < stepIndex ? 'done' : i === stepIndex ? 'on' : ''} aria-current={i === stepIndex ? 'step' : undefined}>
                  <span className="import-step-num">{i < stepIndex ? '✓' : i + 1}</span>
                  {s.label}
                </li>
              ))}
            </ol>

            {step === 'folder' && (
              <>
                {picking === 'unavailable' ? (
                  <ProjectPicker embedded home={home} current={project?.path} title="" body="This computer has no folder window Designer can open, so pick the repository’s folder here." action="Import this folder" onOpen={(path) => open(path)} />
                ) : picking === 'open' ? (
                  <p className="folder-waiting" role="status">Choose the repository’s folder in the window that opened. Designer only reads it until you send changes back.</p>
                ) : (
                  <p>Pick the repository’s folder. Designer only reads it until you send changes back.</p>
                )}
                <div className="actions">
                  <button className="btn" onClick={leaveFolder}>{start === 'projects' ? 'Back' : 'Cancel'}</button>
                  {picking === 'idle' && <button className="btn primary" disabled={busy} onClick={() => void pick()}>Choose folder…</button>}
                </div>
              </>
            )}

            {step === 'how' && (
              <>
                <p>
                  <strong>{opened?.name ?? 'This repo'}</strong> has Storybook, with {stories} stor{stories === 1 ? 'y' : 'ies'}. Choose how its components render on the canvas.
                </p>
                <div className="how-choices" role="group" aria-label="How components render">
                  <button className="how-choice recommended" onClick={withStorybook}>
                    <span className="how-title">Use Storybook <span className="how-badge">Recommended</span></span>
                    <span className="how-body">Components render from your own stories, exactly as your team sees them. Designer starts Storybook if it isn’t running, and Claude covers anything without a story.</span>
                  </button>
                  <button className="how-choice" onClick={letClaude}>
                    <span className="how-title">Let Claude handle everything</span>
                    <span className="how-body">Claude reads the repo and works out how each component renders by itself. Nothing else to start or set up.</span>
                  </button>
                </div>
                <div className="actions">
                  <button className="btn" onClick={() => setStep(start === 'projects' ? 'projects' : 'folder')}>Back</button>
                </div>
              </>
            )}

            {step === 'relay' && (
              <>
                <p>
                  {catalog?.relay && catalog.state === 'ready'
                    ? <>This repo already has a component relay, so its components can open right away.</>
                    : <>Your local Claude Code is reading <strong>{opened?.name ?? 'the repository'}</strong> to find its components and work out how each one mounts. It saves this as a relay in <code>.designer/components.json</code>, so the next open is instant and teammates get it when they pull. It only reads files.</>}
                </p>
                <StorybookRow plan={plan} claudeOnly={claudeOnly} />
                {catalog ? <ProjectScan status={catalog} count={opened?.components.length ?? 0} onAgentSetup={onClose} /> : <div className="hint">Opening the folder…</div>}
                {catalog?.state === 'failed' && <p className="error-box">Claude could not finish the relay. You can try again, or go on with the {opened?.components.length ?? 0} components Designer found by itself.</p>}
                <div className="actions">
                  {catalog?.state === 'failed' && <button className="btn" disabled={busy} onClick={() => target && void open(target, true)}>Try again</button>}
                  {(catalog?.state === 'failed' || catalog?.state === 'local') && plan?.state !== 'starting' && <button className="btn primary" onClick={() => setStep('place')}>Continue</button>}
                  {catalog?.state === 'scanning' && <button className="btn" onClick={onClose}>Finish in the background</button>}
                </div>
              </>
            )}

            {step === 'place' && opened && (
              <>
                <p>
                  Found <strong>{opened.components.length} component{opened.components.length === 1 ? '' : 's'}</strong> in {opened.name}.
                  They go on a <strong>Components</strong> page, rendered from the real code. Select one to edit its props in the right panel, add variants, and send changes back to the repo from <strong>Branches</strong>.
                </p>
                <StorybookRow plan={plan} claudeOnly={claudeOnly} compact />
                {setupCheck && <SetupCheckRow check={setupCheck} sent={sentFix.has('setup')} onAsk={setupCheck.state === 'failed' && onAskFix ? () => ask('setup', [{ id: setupCheck.id ?? '', name: setupCheck.name, error: setupCheck.error ?? 'It did not render.' }]) : undefined} />}
                {catalog?.state === 'local' && catalog.detail && <p className="hint" style={{ padding: 0 }}>Claude Code is not connected, so these are the components Designer found by itself. {catalog.detail}</p>}
                {catalog?.relay && (
                  <div className="relay-note">
                    <span className="relay-pill">Relay ready</span>
                    <span className="faint">{catalog.updatedAt ? `Prepared ${ago(catalog.updatedAt)}` : 'Saved in the repo'}</span>
                    <button className="btn small ghost" disabled={busy} onClick={() => target && void open(target, true)}>Rescan with Claude</button>
                  </div>
                )}
                {groups.length > 0 ? (
                  <ul className="place-groups" aria-label="Component groups">
                    {groups.map(([group, list]) => (
                      <li key={group}>
                        <label>
                          <input type="checkbox" checked={!skipped.has(group)} onChange={(e) => {
                            const next = new Set(skipped);
                            if (e.target.checked) next.delete(group);
                            else next.add(group);
                            setSkipped(next);
                          }} />
                          <strong>{group}</strong>
                          <span className="faint">{list.map((c) => c.name).slice(0, 4).join(', ')}{list.length > 4 ? ` +${list.length - 4}` : ''}</span>
                          <span className="place-count">{list.length}</span>
                        </label>
                      </li>
                    ))}
                  </ul>
                ) : <div className="hint">No reusable components were found. Ask Claude in the chat to point Designer at the right folder.</div>}
                <div className="actions">
                  <button className="btn" disabled={busy} onClick={onClose}>Pick them myself later</button>
                  <button className="btn primary" disabled={busy || !chosen.length} onClick={() => void place()}>
                    {busy ? 'Placing…' : `Put ${chosen.length} on the canvas`}
                  </button>
                </div>
              </>
            )}

            {step === 'check' && (
              <>
                {!result ? (
                  <p role="status">Checking that every component renders on the canvas…</p>
                ) : (
                  <>
                    <p role="status" className="render-summary">
                      <strong>{result.ok} of {result.total}</strong> component{result.total === 1 ? '' : 's'} render.
                      {' '}{renderSources(result)}
                    </p>
                    {result.failed.length > 0 && (
                      <ul className="render-failures" aria-label="Components that did not render">
                        {result.failed.map((f) => (
                          <li key={f.id} title={f.error}><strong>{f.name}</strong><span className="faint">There’s an error</span></li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
                <div className="actions">
                  {result && result.failed.length > 0 && onAskFix && <button className="btn" onClick={() => { ask('check', result.failed); onClose(); }}>Send to Claude</button>}
                  <button className="btn primary" disabled={!result} onClick={onClose}>Done</button>
                </div>
              </>
            )}
          </>
        )}
        {error && <p className="error-box" role="alert" style={{ marginTop: 10 }}>{error}</p>}
      </div>
    </div>
  );
}

function SetupCheckRow({ check, sent, onAsk }: { check: SetupCheck; sent: boolean; onAsk?: () => void }) {
  return (
    <div className={`setup-check ${check.state}`} role="status" aria-label="Setup check">
      <span className="dot" />
      <span className="grow">
        {check.state === 'running' && <>Checking setup: putting <strong>{check.name}</strong> on the board…</>}
        {check.state === 'ok' && <>Setup works: <strong>{check.name}</strong> rendered on the Components page{check.storybook ? ' from Storybook' : ''}. It stays there.</>}
        {check.state === 'failed' && <>There’s an error rendering <strong>{check.name}</strong>, so setup needs a fix.</>}
      </span>
      {check.state === 'failed' && onAsk && (sent ? <span className="faint">Sent to Claude</span> : <button className="btn small primary" onClick={onAsk}>Send to Claude</button>)}
    </div>
  );
}

function StorybookRow({ plan, compact, claudeOnly }: { plan?: StorybookPlan; compact?: boolean; claudeOnly?: boolean }) {
  if (claudeOnly) return compact ? null : <div className="storybook-row faint">Claude is handling everything, so components render through the relay it sets up.</div>;
  if (!plan) return compact ? null : <div className="storybook-row"><span className="dot" /> Looking for Storybook…</div>;
  if (plan.state === 'none') return compact ? null : <div className="storybook-row faint">No Storybook in this repo, so components render through the relay.</div>;
  const how = plan.how === 'running' ? 'already running' : plan.how === 'script' ? 'with the repo’s own script' : plan.how === 'designer' ? 'with Storybook’s CLI' : '';
  return (
    <div className={`storybook-row ${plan.state}`} role="status">
      <span className="dot" />
      <span>
        {plan.state === 'starting' && <>Starting Storybook {how}…</>}
        {plan.state === 'running' && <>Storybook is {plan.how === 'running' ? 'running' : `running, started ${how}`}. {plan.stories} stor{plan.stories === 1 ? 'y' : 'ies'} render from it; the rest use the relay.</>}
        {plan.state === 'failed' && <>Storybook didn’t start, so components render through the relay.</>}
        {!compact && plan.command && <code className="storybook-cmd">{plan.command}</code>}
        {!compact && plan.state === 'failed' && plan.detail && <span className="faint storybook-detail">{plan.detail}</span>}
      </span>
    </div>
  );
}

function renderSources(r: { total: number; viaStorybook: number; fellBack: number }) {
  const relay = r.total - r.viaStorybook - r.fellBack;
  const parts = [
    r.viaStorybook > 0 && `${r.viaStorybook} from Storybook`,
    r.fellBack > 0 && `${r.fellBack} through the relay because their story didn’t load`,
    relay > 0 && `${relay} through the relay`,
  ].filter(Boolean) as string[];
  if (parts.length < 2) return r.viaStorybook === r.total ? 'All from Storybook.' : 'All through the relay.';
  return parts.slice(0, -1).join(', ') + ' and ' + parts[parts.length - 1] + '.';
}
