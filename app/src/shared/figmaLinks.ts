/**
 * Reads any Figma link someone pastes and says what it points at, so one box can take a team,
 * a project (Figma now calls them folders), a file, a page or a single frame.
 *
 * Shapes seen live in Figma's file browser and editor (December 2026):
 *   https://www.figma.com/files/team/799665250929352888/all-folders
 *   https://www.figma.com/files/team/799665250929352888/folder/5597410
 *   https://www.figma.com/files/181033233908053158/team/1535685101263221741   (an organization's team)
 *   https://www.figma.com/files/project/5597410/Name                          (older project links)
 *   https://www.figma.com/design/AbC123/Name?node-id=12-34
 *   https://www.figma.com/file/AbC123/Name, /proto/…, /board/… (FigJam), /slides/…, /make/…
 *   https://www.figma.com/design/AbC123/branch/XyZ789/Name
 */

export type FigmaLink =
  | { kind: 'team'; teamId: string; orgId?: string }
  | { kind: 'folder'; folderId: string; teamId?: string; orgId?: string }
  | { kind: 'file'; fileKey: string; name?: string; nodeId?: string; branchKey?: string; editor: string };

const FILE_KINDS = ['design', 'file', 'proto', 'board', 'slides', 'make', 'site', 'buzz', 'deck'];

/** Figma links write node ids as `12-34`; the APIs want `12:34`. Instance ids like `I1-2;3-4` keep their `;`. */
export function nodeIdFromParam(raw: string) {
  return decodeURIComponent(raw).replace(/-/g, ':');
}

export function parseFigmaLink(text: string): FigmaLink | null {
  const t = text.trim();
  if (!t) return null;
  // A bare team id (long number) is what people copy out of the address bar.
  if (/^\d{12,}$/.test(t)) return { kind: 'team', teamId: t };
  let u: URL;
  try {
    u = new URL(/^https?:\/\//.test(t) ? t : `https://${t}`);
  } catch {
    return null;
  }
  if (!/(^|\.)figma\.com$/.test(u.hostname)) return null;
  const parts = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);

  if (FILE_KINDS.includes(parts[0]) && parts[1]) {
    const branch = parts[2] === 'branch' ? parts[3] : undefined;
    const name = (branch ? parts[4] : parts[2])?.replace(/-/g, ' ');
    const node = u.searchParams.get('node-id') ?? u.searchParams.get('starting-point-node-id');
    return { kind: 'file', fileKey: parts[1], editor: parts[0], ...(branch ? { branchKey: branch } : {}), ...(name ? { name } : {}), ...(node ? { nodeId: nodeIdFromParam(node) } : {}) };
  }

  if (parts[0] === 'files') {
    const at = (word: string) => {
      const i = parts.indexOf(word);
      return i >= 0 && /^\d+$/.test(parts[i + 1] ?? '') ? parts[i + 1] : undefined;
    };
    const teamId = at('team');
    const folderId = at('folder') ?? at('project');
    // /files/<orgId>/team/<teamId>/…: the number right after /files/ is the organization.
    const orgId = /^\d+$/.test(parts[1] ?? '') && parts[2] !== undefined ? parts[1] : undefined;
    if (folderId) return { kind: 'folder', folderId, ...(teamId ? { teamId } : {}), ...(orgId ? { orgId } : {}) };
    if (teamId) return { kind: 'team', teamId, ...(orgId ? { orgId } : {}) };
  }
  return null;
}

/** A link that opens a file (and optionally one node) in Figma. */
export function figmaFileUrl(fileKey: string, nodeId?: string) {
  return `https://www.figma.com/design/${fileKey}${nodeId ? `?node-id=${encodeURIComponent(nodeId.replace(/:/g, '-'))}` : ''}`;
}
