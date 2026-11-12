// Client for the tree endpoints (services/api/src/tree, FR-012, D-068).
import { ApiError } from '../auth/api';

export interface TreeNode { id: string; name: string; gender: 'm' | 'f'; alive: boolean | null; registered: boolean; title: string | null }
export interface FocusView {
  me: string;
  person: TreeNode & {
    family: string | null;
    nasab: TreeNode[];
    path: { id: string; name: string; title: string }[];
    counts: { sons: number; daughters: number; descendants: number };
    mother: (TreeNode & { family: string | null }) | null;
    spouses: (TreeNode & { family: string | null })[];
  };
  grandfather: TreeNode | null;
  fatherId: string | null;
  fatherGeneration: TreeNode[];
  siblings: TreeNode[];
  children: (TreeNode & { motherName: string | null; kids: number })[];
}
export interface SearchHit extends TreeNode { nasab: string; family: string | null; degree: number | null }

async function get<T>(path: string): Promise<T> {
  let r: Response;
  try { r = await fetch(`/api/tree/${path}`, { credentials: 'same-origin' }); } catch { throw new ApiError(0, 'offline'); }
  const json = (await r.json().catch(() => null)) as { error?: string } | null;
  if (!r.ok) throw new ApiError(r.status, json?.error ?? `http_${r.status}`);
  return json as T;
}
export const getFocus = (id: string) => get<FocusView>(`focus/${encodeURIComponent(id)}`);
export const searchTree = (q: string) => get<SearchHit[]>(`search?q=${encodeURIComponent(q)}`);
