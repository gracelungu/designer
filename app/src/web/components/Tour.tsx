import { useEffect, useLayoutEffect, useRef, useState } from 'react';

export interface TourStep {
  /** CSS selector of the part of the app this step points at; none centers the card. */
  target?: string;
  title: string;
  body: string;
  /** Opens what the step talks about (a panel tab, say) before it is shown. */
  before?: () => void;
}

const KEY = 'designer.tour';

export function tourSeen() {
  try {
    return localStorage.getItem(KEY) === 'done';
  } catch {
    return true;
  }
}

function markSeen() {
  try {
    localStorage.setItem(KEY, 'done');
  } catch {
    // Private windows can refuse storage; the tour may show again next time.
  }
}

type Box = { x: number; y: number; w: number; h: number };
const PAD = 6;
const CARD_W = 320;

/**
 * Getting started: a short walk through the app that dims everything but one part at a time and says what it is
 * for. Skippable at any step; Esc skips, arrow keys move. It shows once, and again from the main menu's Help.
 */
export function Tour({ steps, onClose }: { steps: TourStep[]; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [box, setBox] = useState<Box | null>(null);
  const [cardH, setCardH] = useState(180);
  const card = useRef<HTMLDivElement>(null);
  const step = steps[i];
  const last = i === steps.length - 1;

  const close = () => {
    markSeen();
    onClose();
  };
  const go = (n: number) => setI(Math.max(0, Math.min(steps.length - 1, n)));

  useEffect(() => {
    step.before?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [i]);

  // Follow the target while panels open, the window resizes or the layout settles.
  useEffect(() => {
    let raf = 0;
    let prev = '';
    const measure = () => {
      const el = step.target ? document.querySelector(step.target) : null;
      const r = el?.getBoundingClientRect();
      const next = r && r.width > 0 && r.height > 0 ? { x: r.left, y: r.top, w: r.width, h: r.height } : null;
      const key = JSON.stringify(next);
      if (key !== prev) {
        prev = key;
        setBox(next);
      }
      raf = requestAnimationFrame(measure);
    };
    measure();
    return () => cancelAnimationFrame(raf);
  }, [step]);

  useLayoutEffect(() => {
    if (card.current) setCardH(card.current.offsetHeight);
  }, [i, box]);

  useEffect(() => {
    card.current?.querySelector<HTMLButtonElement>('.tour-next')?.focus();
  }, [i]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') close();
      else if (e.key === 'ArrowRight') go(i + 1);
      else if (e.key === 'ArrowLeft') go(i - 1);
      else return;
      e.preventDefault();
      e.stopPropagation();
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  });

  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let pos: { left: number; top: number };
  if (!box) pos = { left: (vw - CARD_W) / 2, top: (vh - cardH) / 2 };
  else {
    const gap = 14;
    const wide = box.w > 300 && box.h < 140;
    const big = box.w > CARD_W * 2 && box.h > cardH * 3;
    // A large area (the canvas) gets the card in its middle; a wide strip (the dock) above or below it;
    // anything else beside it where there is room (right, then left), else below or above it.
    if (big) pos = { left: box.x + box.w / 2 - CARD_W / 2, top: box.y + box.h / 2 - cardH / 2 };
    else if (wide && box.y - gap - cardH > 12) pos = { left: box.x + box.w / 2 - CARD_W / 2, top: box.y - gap - cardH };
    else if (wide && box.y + box.h + gap + cardH < vh - 12) pos = { left: box.x + box.w / 2 - CARD_W / 2, top: box.y + box.h + gap };
    else if (box.x + box.w + gap + CARD_W < vw - 12) pos = { left: box.x + box.w + gap, top: box.y };
    else if (box.x - gap - CARD_W > 12) pos = { left: box.x - gap - CARD_W, top: box.y };
    else if (box.y + box.h + gap + cardH < vh - 12) pos = { left: box.x + box.w / 2 - CARD_W / 2, top: box.y + box.h + gap };
    else pos = { left: box.x + box.w / 2 - CARD_W / 2, top: box.y - gap - cardH };
    // Tall targets (a whole panel): line the card up with its middle instead of its top.
    if (!big && box.h > cardH * 2 && (pos.left > box.x + box.w || pos.left + CARD_W < box.x)) pos.top = box.y + box.h / 2 - cardH / 2;
    pos.left = Math.max(12, Math.min(vw - CARD_W - 12, pos.left));
    pos.top = Math.max(12, Math.min(vh - cardH - 12, pos.top));
  }

  return (
    <div className="tour" data-canvas-keys="off">
      <div className="tour-catch" onClick={(e) => e.stopPropagation()} />
      {box ? (
        <div className="tour-spot" style={{ left: box.x - PAD, top: box.y - PAD, width: box.w + PAD * 2, height: box.h + PAD * 2 }} />
      ) : (
        <div className="tour-dim" />
      )}
      <div ref={card} className="tour-card" role="dialog" aria-label="Getting started" aria-describedby="tour-body" style={{ left: pos.left, top: pos.top, width: CARD_W }}>
        <div className="tour-count faint">{i + 1} of {steps.length}</div>
        <h3>{step.title}</h3>
        <p id="tour-body">{step.body}</p>
        <div className="tour-actions">
          {!last && <button className="btn ghost small tour-skip" onClick={close}>Skip tour</button>}
          <span className="grow" />
          {i > 0 && <button className="btn small" onClick={() => go(i - 1)}>Back</button>}
          <button className="btn small primary tour-next" onClick={() => (last ? close() : go(i + 1))}>{last ? 'Start designing' : i === 0 ? 'Show me around' : 'Next'}</button>
        </div>
        <div className="tour-dots" aria-hidden="true">
          {steps.map((_, n) => <span key={n} className={n === i ? 'on' : ''} />)}
        </div>
      </div>
    </div>
  );
}
