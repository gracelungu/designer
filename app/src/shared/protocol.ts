// Messages exchanged between the Designer UI and its local server.
// Everything Claude-specific in here is filled from the installed Claude Code
// at runtime (models, commands, MCP servers, sessions); nothing is hardcoded.

/** A mode name as Claude Code reports it (from `claude --help`), e.g. manual, acceptEdits, plan, auto. */
export type PermissionMode = string;

export interface ClaudeInstall {
  found: boolean;
  path?: string;
  version?: string;
  loggedIn?: boolean;
  authMethod?: string;
  apiProvider?: string;
  error?: string;
}

export interface ModelOption {
  value: string;
  displayName: string;
  description: string;
  supportedEffortLevels: string[];
  supportsAutoMode: boolean;
  supportsFastMode: boolean;
}

export interface CommandOption {
  name: string;
  description: string;
  argumentHint: string;
  builtin: boolean;
}

export interface McpServerInfo {
  name: string;
  status: string;
  scope?: string;
  error?: string;
  toolCount: number;
}

export interface ModeOption {
  value: PermissionMode;
  label: string;
  description: string;
}

export interface Capabilities {
  claudeVersion?: string;
  models: ModelOption[];
  commands: CommandOption[];
  agents: { name: string; description?: string }[];
  outputStyles: string[];
  outputStyle?: string;
  account: Record<string, unknown>;
  mcpServers: McpServerInfo[];
  modes: ModeOption[];
  fastMode?: string;
}

export interface SessionSummary {
  sessionId: string;
  title: string;
  lastModified: number;
  gitBranch?: string;
}

export interface MemoryFile {
  scope: 'project' | 'project-local' | 'user';
  path: string;
  exists: boolean;
  content: string;
}

export interface StoryEntry {
  file: string;
  title: string;
  stories: { exportName: string; name: string; id: string }[];
}

export interface GitStatus {
  isRepo: boolean;
  branch?: string;
  remote?: string;
  ahead: number;
  behind: number;
  changed: { path: string; status: string }[];
  lastCommit?: string;
}

export interface ProjectInfo {
  path: string;
  name: string;
  git: GitStatus;
  scripts: Record<string, string>;
  stories: StoryEntry[];
  /** Reusable components found in the source, with their props, linked to their stories. */
  components: ComponentEntry[];
  componentNotes?: string[];
  catalog?: ComponentCatalogStatus;
}

export type PackageManager = 'npm' | 'pnpm' | 'yarn' | 'bun';
export type FrameworkId = 'next' | 'nuxt' | 'remix' | 'react-router' | 'astro' | 'sveltekit' | 'gatsby' | 'angular' | 'cra' | 'vite' | 'parcel' | 'webpack' | 'node' | 'unknown';

export interface ComponentProp {
  name: string;
  type?: string;
  optional: boolean;
  default?: string;
}

export interface ComponentEntry {
  name: string;
  /** Path relative to the project. */
  file: string;
  /** The export to import it by ("default" for a default export). */
  exportName: string;
  framework: 'react' | 'vue' | 'svelte' | 'custom';
  props: ComponentProp[];
  /** Storybook story ids that render it; empty when it has no story yet. */
  storyIds: string[];
  /** A source-derived group, such as Forms or Primitives/Input. */
  group?: string;
}

export type ComponentScanStep = 'connect' | 'inspect' | 'catalog' | 'validate';

export interface ComponentCatalogStatus {
  state: 'scanning' | 'ready' | 'local' | 'failed';
  step?: ComponentScanStep;
  activity?: string;
  detail?: string;
  /** Loaded from the component relay saved in the repo (.designer/components.json), so Claude did not need to run. */
  relay?: boolean;
  /** When Claude last prepared the relay. */
  updatedAt?: number;
}

/** How the import renders components through the repo's own Storybook, when it has stories. */
export interface StorybookPlan {
  state: 'none' | 'starting' | 'running' | 'failed';
  /** Already running on this computer, started with the repo's own script, or started with Designer's command. */
  how?: 'running' | 'script' | 'designer';
  command?: string;
  url?: string;
  stories: number;
  detail?: string;
}

/** A project opened before, for the Projects list. */
export interface RecentProject {
  path: string;
  name: string;
  openedAt: number;
  /** The repo already has a component relay, so it opens without a scan. */
  relay: boolean;
}

export interface PullRequestInfo {
  number: number;
  title: string;
  url: string;
  state: 'open' | 'draft' | 'merged' | 'closed';
}

export interface BranchInfo {
  name: string;
  current: boolean;
  /** Exists in this checkout. */
  local: boolean;
  /** Exists on origin. */
  remote: boolean;
  /** Commits on this branch that the main branch does not have, and the reverse. */
  ahead: number;
  behind: number;
  updated: number;
  title: string;
  author?: string;
  pr?: PullRequestInfo;
}

export interface BranchList {
  current: string | null;
  base: string;
  /** Uncommitted files. */
  changed: number;
  /** Commits on the current branch not on its upstream yet, and the reverse. */
  unpushed: number;
  incoming: number;
  remote?: string;
  /** Pull requests come from GitHub through gh; null when gh is not available, with the reason. */
  pullRequests: { available: boolean; reason?: string };
  branches: BranchInfo[];
}

export interface ComponentSource {
  file: string;
  exportName: string;
}

export function componentKey(source: ComponentSource) {
  return JSON.stringify([source.file, source.exportName]);
}

/** How a project runs, worked out from its files. */
export interface ProjectPlan {
  framework: FrameworkId;
  frameworkName: string;
  packageManager: PackageManager;
  packageManagerReason: string;
  /** Folder of the app to run, relative to the project ("." or e.g. "apps/web" in a monorepo). */
  appDir: string;
  /** Where dependencies get installed (the workspace root in a monorepo). */
  installDir: string;
  devScript?: string;
  devCommand?: string;
  installCommand?: string;
  needsInstall: boolean;
  portEnv: boolean;
  portFlag: boolean;
  asksWhenPortBusy: boolean;
  hasStorybook: boolean;
  notes: string[];
}

export type SetupTaskStatus = 'pending' | 'running' | 'done' | 'skipped' | 'failed';
/** One step of getting a project running, as Claude planned it (or Designer, when it replays a saved recipe). */
export interface SetupTask {
  id: string;
  label: string;
  status: SetupTaskStatus;
  detail?: string;
}
/** Something Claude did while setting up: a command it ran, a file it read, a server it started. */
export interface SetupActivity {
  id: string;
  kind: 'run' | 'read' | 'search' | 'edit' | 'preview' | 'web' | 'other';
  text: string;
  status: 'running' | 'done' | 'error';
}

/** What Claude found out about a project and how Designer previews it. Adapts the app to the repo. */
export interface ProjectProfile {
  /** One or two plain sentences on what the repo is. */
  summary: string;
  /** Short stack label, e.g. "Next.js + Tailwind (pnpm)". */
  stack: string;
  /** What Designer shows on the canvas: the running app, Storybook stories, both, or nothing yet. */
  preview: 'app' | 'storybook' | 'both' | 'none';
  /** How single components get onto the canvas: from Storybook stories, or only as part of the running app. */
  components: 'storybook' | 'app' | 'none';
  /** Things the designer should know (env vars it stubbed, pages worth opening, caveats). */
  notes: string[];
  /** A path in the app worth opening first, e.g. "/dashboard". */
  startPath?: string;
}

/** A command that starts or prepares the project, as it worked once. `$PORT` in the command is a free port. */
export interface RecipeCommand {
  command: string;
  /** Folder to run it in, relative to the project. */
  cwd: string;
  env?: Record<string, string>;
}
/** How a project runs, saved in .designer/run.json after a setup works, so the next open is instant. */
export interface RunRecipe {
  version: 1;
  /** Prepare steps (install, codegen) and a path that, when it exists, means the step can be skipped. */
  prepare: (RecipeCommand & { skipIf?: string })[];
  app?: RecipeCommand;
  storybook?: RecipeCommand;
  profile: ProjectProfile;
  savedAt: string;
}

/** Progress of an explicit project preview setup. */
export interface SetupState {
  project: string;
  status: 'running' | 'done' | 'failed';
  by: 'saved' | 'local' | 'claude';
  tasks: SetupTask[];
  activity: SetupActivity[];
  /** Claude's latest words, shown under the title while it works. */
  message?: string;
  profile?: ProjectProfile;
  appUrl?: string;
  storybookUrl?: string;
  error?: string;
  startedAt: number;
  finishedAt?: number;
}

/** A comment pinned to the canvas. Saved as .designer/comments/<id>.json so it travels with the repo. */
export interface CanvasComment {
  id: string;
  num: number;
  /** Where it was dropped, in canvas pixels (used if its layer is gone). */
  x: number;
  y: number;
  /** The frame (or layer) it is pinned to; dx/dy are its offset inside that layer. */
  nodeId: string | null;
  dx: number;
  dy: number;
  author: string;
  text: string;
  at: number;
  resolved: boolean;
  replies: { author: string; text: string; at: number }[];
  /** The design file it belongs to, when not the repo's main file (see server/home.ts). */
  file?: string;
}

/** One frame of a shareable preview, drawn by the canvas. */
export interface PreviewFrame {
  id: string;
  name: string;
  w: number;
  h: number;
  svg: string;
  css?: string;
  /** Coded components inside it, or the components its layers link to. */
  components?: { name: string; storyId?: string; file?: string }[];
  /** Comment pins inside the frame, in frame pixels. */
  pins?: { id: string; x: number; y: number }[];
}

/** Where a project's pull requests live. */
export type ReviewHost = 'github' | 'azure';

export interface ReviewStatus {
  host: ReviewHost | null;
  /** Ready to list pull requests; otherwise `problem` says what is missing. */
  ready: boolean;
  problem?: string;
  /** For Azure DevOps: organization, project and repository read from the remote. */
  org?: string;
  project?: string;
  repo?: string;
}

export interface PullRequestSummary {
  id: number;
  title: string;
  author: string;
  branch: string;
  target: string;
  status: string;
  url: string;
  draft?: boolean;
  updatedAt?: string;
}

export interface ReviewThread {
  id: string;
  /** File and line the thread is on, if it is a code comment. */
  file?: string;
  line?: number;
  resolved: boolean;
  comments: { id: string; author: string; text: string; at?: string }[];
}

export interface FileChange {
  toolUseId: string;
  tool: string;
  path: string;
  before: string;
  after: string;
}

/** One view (a story or a page) photographed before and after a change. Image fields are file names in the review's folder. */
export interface VisualShot {
  key: string;
  label: string;
  kind: 'story' | 'page';
  storyId?: string;
  url?: string;
  before?: string;
  after?: string;
  /** Before and after with every changed pixel in red. Only there when something changed. */
  diff?: string;
  /** Share of pixels that changed, 0..1. */
  changed?: number;
  sizeChanged?: boolean;
  error?: string;
}

/** A visual review of one change: what Claude (or a token edit) did, and how it looks before and after. */
export interface VisualReview {
  id: string;
  title: string;
  createdAt: number;
  files: string[];
  shots: VisualShot[];
  note?: string;
  /** Still taking the after pictures. */
  capturing?: boolean;
  /** The pull request it was sent in. */
  sentIn?: string;
  proposal?: { base: string; intent: { name: string; scope: ProposalScope; token?: string; changes: DesignChange[] }[];
    hashes: Record<string, string>; checks: ProposalCheck[] };
}

export type ShareStep = 'branch' | 'save' | 'screenshots' | 'push' | 'pr';

/** A saved version, in designer words: a git commit. */
export interface VersionEntry {
  id: string;
  short: string;
  title: string;
  description?: string;
  author: string;
  date: number;
  /** A named version (a tag Designer made), shown as a milestone. */
  name?: string;
  /** Files changed in it. */
  files: number;
  /** Not on the team's copy yet. */
  local: boolean;
}

/** A variation, in designer words: a git branch. */
export interface Variation {
  name: string;
  current: boolean;
  /** Last change on it. */
  updated: number;
  title: string;
  /** On the team's copy too. */
  shared: boolean;
  remoteOnly?: boolean;
}

export interface WorkspaceManifest {
  format: 'designer-workspace';
  version: 1;
  id: string;
  name: string;
}

export interface WorkspaceTracking {
  manifest: WorkspaceManifest | null;
  tracked: boolean;
  pending: boolean;
  defaultName: string;
  canvasTracked: boolean;
  commentThreads: number;
  reason: string | null;
}

export interface TeamSyncStatus {
  branch: string | null;
  enabledBranch: string | null;
  reason: string | null;
}

export interface VersionHistory {
  branch?: string;
  main: string;
  versions: VersionEntry[];
  variations: Variation[];
  unsaved: number;
  ahead: number;
  behind: number;
  remote?: string;
}

/** An image or text file attached to a chat message. */
export interface Attachment {
  name: string;
  mediaType: string;
  /** Base64 for images, plain text for text files. */
  data: string;
}

/**
 * Layers in a simple, Figma-like shape that Claude writes (from a Figma file, or from scratch)
 * and the canvas turns into editable layers.
 */
export interface SimpleNode {
  type: 'frame' | 'group' | 'rect' | 'ellipse' | 'line' | 'text' | 'image' | 'component';
  name?: string;
  x?: number;
  y?: number;
  w?: number;
  h?: number;
  fill?: string;
  stroke?: string;
  strokeWidth?: number;
  radius?: number | [number, number, number, number];
  opacity?: number;
  rotation?: number;
  clip?: boolean;
  shadow?: { x?: number; y?: number; blur?: number; spread?: number; color?: string; opacity?: number };
  text?: { content: string; fontFamily?: string; fontSize?: number; fontWeight?: number; color?: string; align?: 'left' | 'center' | 'right'; lineHeight?: number; letterSpacing?: number; italic?: boolean };
  layout?: { mode: 'horizontal' | 'vertical'; gap?: number; padding?: number | [number, number, number, number]; align?: 'start' | 'center' | 'end' | 'space-between'; counterAlign?: 'start' | 'center' | 'end' | 'stretch' };
  sizing?: { h?: 'fixed' | 'hug' | 'fill'; v?: 'fixed' | 'hug' | 'fill' };
  imageUrl?: string;
  /** For type component: a Storybook story id, rendered live from the repo's code. */
  storyId?: string;
  args?: Record<string, unknown>;
  /** Links a design layer to the coded component that implements it. */
  codeLink?: { storyId?: string; file?: string; exportName?: string };
  children?: SimpleNode[];
}

export type CanvasOp =
  | { kind: 'add-nodes'; nodes: SimpleNode[]; nextToSelection?: boolean; select?: boolean; /** Keep the layers' layout but move them as a block to free space. */ atFreeSpot?: boolean }
  | { kind: 'update-nodes'; updates: (Partial<SimpleNode> & { id: string })[] }
  | { kind: 'show-source-component'; project: string; component: ComponentEntry; nextToSelection?: boolean }
  | { kind: 'show-component'; storyId: string; title: string; src: string; args?: Record<string, unknown>; nextToSelection?: boolean; file?: string }
  | { kind: 'show-page'; url: string; src: string; name: string; width: number; height: number }
  | { kind: 'select'; ids: string[] };

/** What the canvas tells Claude about itself: the selection in detail and the top-level layers in brief. */
export interface CanvasState {
  selection: unknown[];
  layers: { id: string; name: string; type: string; x: number; y: number; w: number; h: number; children?: number }[];
}

// ----- Two-way sync between canvas layers and code -----

/** One property of a layer that changed, in design terms (Fill, Corner radius, ...). */
export interface DesignChange {
  /** Key in a sync snapshot, e.g. fill, radius, padding, fontSize, content, or arg:<name> for a prop. */
  prop: string;
  label: string;
  from: unknown;
  to: unknown;
  /** The same change as CSS, when there is one (e.g. "background-color: #2563EB"). */
  css?: string;
}

/** A canvas layer linked to code, with what changed on the canvas since design and code last matched. */
export type ProposalScope = 'example' | 'component' | 'token';

export interface ProposalPlan {
  prepare: RecipeCommand[];
  preview?: RecipeCommand;
  routes: string[];
  checks: RecipeCommand[];
}

export interface ProposalCheck {
  command: string;
  status: 'passed' | 'failed' | 'skipped';
  detail?: string;
}

export interface LayerSync {
  layerId: string;
  name: string;
  /** design: a design layer linked to a component; component: a live render whose props changed. */
  kind: 'design' | 'component';
  storyId?: string;
  file?: string;
  exportName?: string;
  changes: DesignChange[];
  scope?: ProposalScope;
  token?: string;
}

export interface SyncFile {
  path: string;
  /** null when Claude created the file. */
  before: string | null;
  after: string;
}

/** A design-to-code request run by the local Claude Code, and the code change it proposes. */
export interface SyncJob {
  project?: string;
  id: string;
  layers: LayerSync[];
  status: 'running' | 'review' | 'kept' | 'discarded' | 'failed';
  progress: string[];
  files: SyncFile[];
  summary: string;
  plan?: ProposalPlan;
  targetSvg?: string;
  references?: string[];
  verifying?: boolean;
  evidence?: VisualReview;
  error?: string;
  createdAt: number;
}

/** Code that changed under the canvas: a pull, a commit or a branch switch moved HEAD. */
export interface CodeChange {
  from: string;
  to: string;
  files: string[];
  reason: 'pull' | 'head';
}

// ----- WebSocket: client -> server -----
export type ClientMessage =
  | { type: 'start'; resume?: string; model?: string; effort?: string; mode?: PermissionMode }
  | { type: 'prompt'; text: string; attachments?: Attachment[]; context?: string }
  | { type: 'canvas-state'; state: CanvasState }
  | { type: 'canvas-result'; requestId: string; result: unknown }
  | { type: 'interrupt' }
  | { type: 'set-model'; model: string }
  | { type: 'set-mode'; mode: PermissionMode }
  | { type: 'permission'; requestId: string; allow: boolean; message?: string }
  | { type: 'rewind'; userMessageId: string; dryRun?: boolean }
  | { type: 'connect-figma'; url: string }
  | { type: 'stop' };

// ----- WebSocket: server -> client -----
export type ChatItem =
  | { kind: 'user'; id: string; text: string; userMessageId?: string; attachments?: { name: string; mediaType: string; preview?: string }[]; context?: string }
  | { kind: 'assistant'; id: string; text: string; streaming?: boolean }
  | { kind: 'thinking'; id: string; text: string }
  | { kind: 'tool'; id: string; name: string; summary: string; input: unknown; status: 'running' | 'done' | 'error'; output?: string }
  | { kind: 'permission'; id: string; requestId: string; tool: string; summary: string; input: unknown; state: 'pending' | 'allowed' | 'denied' }
  | { kind: 'result'; id: string; ok: boolean; text: string; costUsd?: number; durationMs?: number; turns?: number }
  | { kind: 'system'; id: string; text: string }
  | { kind: 'error'; id: string; text: string };

export type ServerMessage =
  | { type: 'figma-bridge'; state: import('../server/figmaBridge').BridgeState; pushed?: boolean }
  | { type: 'session'; sessionId?: string; model?: string; effort?: string; mode?: PermissionMode; running: boolean; busy: boolean }
  | { type: 'item'; item: ChatItem }
  | { type: 'delta'; id: string; text: string }
  | { type: 'file-change'; change: FileChange }
  | { type: 'rewound'; userMessageId: string; dryRun: boolean; result: { canRewind: boolean; error?: string; filesChanged?: string[]; insertions?: number; deletions?: number } }
  | { type: 'history'; items: ChatItem[] }
  | { type: 'project'; project: ProjectInfo | null }
  | { type: 'component-catalog'; project: ProjectInfo }
  | { type: 'component-scan'; path: string; catalog: ComponentCatalogStatus }
  | { type: 'run'; kind: 'app' | 'storybook'; url: string }
  | { type: 'storybook-plan'; path: string; plan: StorybookPlan }
  | { type: 'setup'; setup: SetupState | null }
  | { type: 'canvas-op'; requestId: string; op: CanvasOp }
  | { type: 'sync'; job: SyncJob }
  | { type: 'code-changed'; change: CodeChange }
  | { type: 'comments'; comments: CanvasComment[] }
  | { type: 'review'; review: VisualReview }
  | { type: 'share-step'; step: ShareStep; state: 'running' | 'done' | 'skipped' | 'error'; detail?: string }
  | { type: 'error'; text: string };

// ----- Home: organizations, projects and design files (see server/home.ts for the mapping) -----
export type OrgHost = 'github' | 'azure' | 'gitlab' | 'bitbucket' | 'other' | 'local';

export interface HomeOrg {
  /** `github:acme`, `azure:contoso`, or `local` for repos with no remote. */
  id: string;
  name: string;
  host: OrgHost;
  projects: number;
  web?: string;
}

/** A drawing of a file's first frames, for its card. */
export interface FileSketch {
  x: number;
  y: number;
  w: number;
  h: number;
  background: string;
  shapes: { x: number; y: number; w: number; h: number; kind: 'rect' | 'ellipse' | 'text' | 'code'; fill?: string; r: number; depth: number }[];
}

export interface DesignFile {
  /** `canvas` is the repo's main file (.designer/canvas.json); others are .designer/files/<id>.json. */
  id: string;
  /** The repo (or Designer's own folder, for drafts). */
  project: string;
  name: string;
  updatedAt: number;
  createdAt?: number;
  pages: string[];
  sketch: FileSketch;
  /** Committed to git, so teammates get it. Otherwise it is only on this computer. */
  shared: boolean;
  /** The canvas rendered a card image for it on this computer (else the card draws its sketch). */
  thumb?: boolean;
}

export interface HomeProject {
  path: string;
  name: string;
  org: string;
  branch?: string;
  remote?: string;
  files: DesignFile[];
  updatedAt?: number;
  openedAt?: number;
  relay: boolean;
}

export interface HomeData {
  orgs: HomeOrg[];
  projects: HomeProject[];
  /** Files in Designer's own folder, not in any repo. */
  drafts: DesignFile[];
  draftsPath: string;
}

export interface RemoteRepo {
  name: string;
  description?: string;
  url: string;
  updatedAt?: number;
  private: boolean;
}
