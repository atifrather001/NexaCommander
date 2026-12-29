// Folder comparison rules and sync planning. Pure functions: the main process fills in file details, the window
// decides what to show and what a sync would do.
import type { CmpNode, CmpSide, CmpStatus } from './types';

/** Status of a file that exists on both sides. `sameContent` is null when contents weren't compared. */
export function fileStatus(left: CmpSide, right: CmpSide, tolerance: number, sameContent: boolean | null, sizeOnly = false): CmpStatus {
  const dt = (left.mtime - right.mtime) / 1000;
  const sameTime = Math.abs(dt) <= tolerance;
  if (sameContent === true) return 'same';
  if (sameContent === null && left.size === right.size && (sameTime || sizeOnly)) return 'same';
  if (sameTime) return 'different';
  return dt > 0 ? 'leftNewer' : 'rightNewer';
}

/** A folder is "same" only when everything in it is. */
export function folderStatus(children: CmpNode[]): CmpStatus {
  return children.every((c) => c.status === 'same') ? 'same' : 'different';
}

export type SyncMode = 'updateRight' | 'updateLeft' | 'updateBoth' | 'mirrorRight' | 'mirrorLeft';

export const SYNC_MODES: { id: SyncMode; label: string; help: string }[] = [
  { id: 'updateRight', label: 'Update right', help: 'Copy new and newer files from left to right. Nothing is deleted.' },
  { id: 'updateLeft', label: 'Update left', help: 'Copy new and newer files from right to left. Nothing is deleted.' },
  { id: 'updateBoth', label: 'Update both', help: 'Copy new and newer files in both directions. Nothing is deleted.' },
  { id: 'mirrorRight', label: 'Mirror to right', help: 'Make the right side match the left. Files only on the right are deleted.' },
  { id: 'mirrorLeft', label: 'Mirror to left', help: 'Make the left side match the right. Files only on the left are deleted.' },
];

export interface SyncAction {
  op: 'copyRight' | 'copyLeft' | 'deleteRight' | 'deleteLeft';
  rel: string;
  /** Name on the right, when it differs by letter case. */
  rightRel: string;
  isDir: boolean;
  size: number;
}

function actionFor(status: CmpStatus, mode: SyncMode): SyncAction['op'] | null {
  switch (mode) {
    case 'updateRight':
      return status === 'leftOnly' || status === 'leftNewer' ? 'copyRight' : null;
    case 'updateLeft':
      return status === 'rightOnly' || status === 'rightNewer' ? 'copyLeft' : null;
    case 'updateBoth':
      if (status === 'leftOnly' || status === 'leftNewer') return 'copyRight';
      return status === 'rightOnly' || status === 'rightNewer' ? 'copyLeft' : null;
    case 'mirrorRight':
      if (status === 'same') return null;
      return status === 'rightOnly' ? 'deleteRight' : 'copyRight';
    case 'mirrorLeft':
      if (status === 'same') return null;
      return status === 'leftOnly' ? 'deleteLeft' : 'copyLeft';
  }
}

/** What a sync would do. A folder that exists on one side only is one action, not one per file. */
export function planSync(nodes: CmpNode[], mode: SyncMode, rightBase = ''): SyncAction[] {
  const out: SyncAction[] = [];
  for (const n of nodes) {
    const rightRel = rightBase + (n.rightName ?? n.name);
    if (n.isDir && n.left && n.right) {
      out.push(...planSync(n.children ?? [], mode, `${rightRel}/`));
      continue;
    }
    const op = actionFor(n.status, mode);
    if (op) out.push({ op, rel: n.rel, rightRel, isDir: n.isDir, size: totalSize(n, op === 'copyLeft' || op === 'deleteRight' ? 'right' : 'left') });
  }
  return out;
}

function totalSize(n: CmpNode, side: 'left' | 'right'): number {
  if (!n.isDir) return n[side]?.size ?? 0;
  return (n.children ?? []).reduce((s, c) => s + totalSize(c, side), 0);
}

export function countStatuses(nodes: CmpNode[], into: Record<CmpStatus, number> = { same: 0, different: 0, leftNewer: 0, rightNewer: 0, leftOnly: 0, rightOnly: 0 }): Record<CmpStatus, number> {
  for (const n of nodes) {
    if (n.isDir) countStatuses(n.children ?? [], into);
    else into[n.status]++;
  }
  return into;
}
