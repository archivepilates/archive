// This is the staff workspace folder, never a member page or a title lookup.
const ongoing = { id: "2e3d49eae4bf80bc8ea8c91808914670", root: "22dd49eae4bf80258427fe92a4b6ce2c" };
type Read = (path: string, method: "GET") => Promise<any>;
const compact = (id: unknown) => String(id || "").replaceAll("-", "").toLowerCase();
const valid = (id: string) => /^[0-9a-f]{32}$/.test(id);
const blocked = "Notion 차트 경로를 확인할 수 없습니다. 기존 연결과 담당 강사 폴더를 확인하세요.";
const trashed = "Notion 차트 또는 상위 폴더가 휴지통에 있습니다. 원래 경로를 확인하세요.";

async function readActive(read: Read, id: string, kind: "page" | "block") {
  if (!valid(id)) throw new Error(blocked);
  const item = await read(`${kind}s/${id}`, "GET").catch(() => null);
  if (!item || item.object !== kind || compact(item.id) !== id) throw new Error(blocked);
  if (item.archived || item.in_trash) throw new Error(trashed);
  if (item.archived !== false && item.in_trash !== false) throw new Error(blocked);
  return item;
}

export async function checkOngoingFolder(read: Read) {
  try {
    const page = await readActive(read, ongoing.id, "page");
    if (page.parent?.type !== "page_id" || compact(page.parent.page_id) !== ongoing.root) return "moved";
    await readActive(read, ongoing.root, "page");
    return "active";
  } catch (error) {
    return error instanceof Error && error.message === trashed ? "trashed" : "unverified";
  }
}

export async function guardNewMemberFolder(rootId: string, read: Read) {
  if (compact(rootId) !== ongoing.root) return;
  const state = await checkOngoingFolder(read);
  if (state !== "active") throw new Error(state === "trashed" ? trashed : blocked);
}

// Walk the actual ancestry, including the historical toggle above older sessions.
// A missing or trashed binding must never fall through to page creation.
export async function assertPrivateChartPath(read: Read, rootId: string, sessionId?: string, memberId?: string) {
  const root = compact(rootId);
  let id = compact(sessionId || memberId);
  if (!valid(root) || !id) throw new Error(blocked);
  let kind: "page" | "block" = "page";
  let parentId = "";
  const seen = new Set<string>();
  for (let depth = 0; depth < 8; depth++) {
    if (seen.has(id)) throw new Error(blocked);
    seen.add(id);
    const item = await readActive(read, id, kind);
    if (kind === "block" && item.type !== "toggle") throw new Error(blocked);
    if (id === root) {
      if (kind !== "page" || !parentId) throw new Error(blocked);
      return parentId;
    }
    if (id === ongoing.id && (root !== ongoing.root || !parentId || compact(item.parent?.page_id) !== root))
      throw new Error(blocked);
    if (kind === "page" && (!sessionId || depth > 0) && !parentId) {
      if (memberId && compact(memberId) !== id) throw new Error(blocked);
      parentId = id;
    }
    const parent = item.parent;
    if (parent?.type !== "page_id" && parent?.type !== "block_id") throw new Error(blocked);
    id = compact(parent[parent.type]);
    kind = parent.type === "page_id" ? "page" : "block";
  }
  throw new Error(blocked);
}
