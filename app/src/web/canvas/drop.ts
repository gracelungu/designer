// Dragging a component from the Library onto the canvas, and what Claude gets when a component breaks.
import type { ComponentEntry } from '../../shared/protocol';

/** The drag data type a component row in the Library carries: its componentKey. */
export const COMPONENT_DRAG_TYPE = 'application/x-designer-code-component';

/** True while a Library component (not a file or an image) is being dragged. */
export function isComponentDrag(e: DragEvent) {
  return !!e.dataTransfer && [...e.dataTransfer.types].includes(COMPONENT_DRAG_TYPE);
}

export interface ComponentProblem {
  /** The component, when the problem belongs to one. */
  component?: Pick<ComponentEntry, 'name' | 'file'>;
  /** Its name when only the canvas layer is known. */
  name?: string;
  error: string;
}

/**
 * The message Claude gets for components that failed to build or render. The person only sees
 * "There's an error"; the full error text goes here so Claude can fix it.
 */
export function fixPrompt(problems: ComponentProblem[]) {
  const label = (p: ComponentProblem) => {
    const name = p.component?.name ?? p.name ?? 'A component';
    return p.component?.file ? `${name} (${p.component.file})` : name;
  };
  const one = problems.length === 1;
  return [
    one
      ? `${label(problems[0])} hit an error when I put it on the canvas:`
      : `${problems.length} components hit an error when I put them on the canvas:`,
    '',
    ...problems.map((p) => (one ? '' : `- ${label(p)}:\n`) + '```\n' + p.error.trim().slice(0, 4000) + '\n```'),
    '',
    "Find out why each one fails to build or render in Designer's preview (missing providers or global CSS, required props, path aliases, dependencies) and fix it so it renders.",
    'Prefer fixing the relay in .designer/components.json over changing the component itself. If the component code needs a change, tell me what and why before you change it.',
  ].join('\n');
}

/**
 * The component Designer puts on the board during setup to check rendering works: one with a story when Storybook
 * runs, a simple-looking one with few required props otherwise.
 */
export function pickCheckComponent(components: ComponentEntry[], storybook: boolean): ComponentEntry | undefined {
  const score = (c: ComponentEntry) => {
    let s = c.props.filter((p) => !p.optional && p.default === undefined).length * 3;
    if (storybook && !c.storyIds.length) s += 10;
    if (/^(button|badge|tag|chip|label|avatar|card)$/i.test(c.name)) s -= 4;
    else if (/button|badge|tag|chip|label|avatar|card/i.test(c.name)) s -= 2;
    if (/provider|layout|page|context|router|modal|dialog/i.test(c.name)) s += 5;
    return s;
  };
  return [...components].sort((a, b) => score(a) - score(b) || a.name.localeCompare(b.name))[0];
}
