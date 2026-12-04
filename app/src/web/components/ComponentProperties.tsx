import type { CodeInfo, Editor } from '../../../../editor/src/index.js';
import { PropRow, useCanvasTick } from './CodePanel';

/**
 * The props of a selected live component, in the Style panel, so editing
 * them doesn't need the Code view. Prop edits re-render the real component; changes go to code from Branches.
 */
export function ComponentProperties({ editor, onVariant, onEditAsDesign, onSend, onAskFix, pending }: {
  editor: Editor;
  /** Hands the full error of a component that broke to Claude. */
  onAskFix: (id: string, error: string) => void;
  onVariant: (id: string) => void;
  /** Turns the live component into editable design layers. */
  onEditAsDesign: (id: string) => void;
  onSend: () => void;
  /** Layers whose edits are not in the code yet. */
  pending: number;
}) {
  useCanvasTick(editor);
  const store = editor.store;
  const sel = store.selected();
  if (sel.length !== 1) return null;
  const n = sel[0];
  if (n.type !== 'code' || n.code?.kind !== 'component') return null;
  const code = n.code;
  const info: CodeInfo = editor.code.info.get(n.id) ?? {};
  const args = { ...(info.initialArgs ?? {}), ...(code.args ?? {}) };
  const props = Object.entries(info.argTypes ?? {});
  const changed = Object.keys(code.args ?? {}).filter((k) => JSON.stringify(code.args[k]) !== JSON.stringify(info.initialArgs?.[k]));
  return (
    <section className="component-props" aria-label="Component properties">
      <div className="section-title">
        <span><span className="code-glyph" aria-hidden="true">◇</span> {code.title || n.name}</span>
        {changed.length > 0 && <button className="btn small ghost" onClick={() => store.transact(() => void (code.args = {}))}>Reset</button>}
      </div>
      {code.file && <div className="faint mono cprop-file">{code.file}</div>}
      {info.error && (
        <div className="comp-error" role="alert">
          <span className="comp-error-mark" aria-hidden="true">!</span>
          <span className="grow">There’s an error.</span>
          <button className="btn small primary" onClick={() => onAskFix(n.id, info.error!)}>Send to Claude</button>
        </div>
      )}
      {!code.src && !info.error && <div className="hint">Building the live preview…</div>}
      {code.src && !info.argTypes && !info.error && <div className="hint">Reading props from the component…</div>}
      {info.argTypes && !props.length && <div className="hint">This component has no editable props.</div>}
      {props.map(([k, a]) => (
        <PropRow key={k} name={k} arg={a} value={args[k]} changed={code.args?.[k] !== undefined} onChange={(v) => store.transact(() => void (code.args = { ...code.args, [k]: v }))} />
      ))}
      <div className="cprop-actions">
        <button className="btn small" onClick={() => onVariant(n.id)}>Add variant</button>
        <button className="btn small" onClick={() => editor.code.interact(n.id)}>Interact</button>
        <button className="btn small" disabled={!code.src} title="Make editable layers from this component (Alt+Mod+E)" onClick={() => onEditAsDesign(n.id)}>Edit as design</button>
        {pending > 0 && <button className="btn small primary" onClick={onSend}>Send {pending} change{pending === 1 ? '' : 's'} to code</button>}
      </div>
    </section>
  );
}
