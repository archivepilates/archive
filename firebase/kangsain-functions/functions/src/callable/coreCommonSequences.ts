import type { DocumentData, Transaction } from "firebase-admin/firestore";
import type { CallableRequest } from "firebase-functions/v2/https";
import { db } from "../config/firebase";
import { requireStaff } from "../security/authGuards";
import { AppError } from "../utils/errors";

const prefix = "(공통)";
const safeId = /^[A-Za-z0-9_-]{1,100}$/;
const stages = ["warm", "main", "cool"];
const unavailable = () => new AppError("NOT_FOUND", "공통 시퀀스를 확인할 수 없습니다. 목록을 다시 확인하세요.");
const text = (value: unknown) => typeof value === "string" ? value : "";

function shared(note: DocumentData | undefined, id: string, studioId: string): note is DocumentData {
  return !!note && safeId.test(id) && note.deleted === false && !!text(note.ownerUid) &&
    (note.studioId === undefined || note.studioId === studioId) &&
    text(note.title).startsWith(prefix) && note.title.length <= 70 &&
    Number.isInteger(note.moveCount) && note.moveCount >= 0 && note.moveCount <= 90;
}

// Original notes carry only ownerUid. Never infer a studio from the typed teacher name.
async function authorMatches(tx: Transaction, uid: string, studioId: string) {
  const authors = await tx.get(db.collection("staffs").where("uid", "==", uid).select("studioId").limit(2));
  return authors.size === 1 && authors.docs[0].get("studioId") === studioId;
}

async function listCommon(tx: Transaction, studioId: string) {
  // '*' immediately follows ')' in the title index, including titles with no space after the marker.
  const pageSize = 100;
  const query = db.collection("sequenceNotes").orderBy("title").endBefore("(공통*").limit(pageSize)
    .select("ownerUid", "studioId", "title", "deleted", "teacher", "equipment", "date", "goal", "moveCount", "updatedAt");
  const notes: { id: string; note: DocumentData }[] = [];
  const owners = new Map<string, boolean>();
  let page = await tx.get(query.startAt(prefix));
  for (;;) {
    for (const doc of page.docs) {
      const note = doc.data();
      if (!shared(note, doc.id, studioId)) continue;
      if (!owners.has(note.ownerUid)) owners.set(note.ownerUid, await authorMatches(tx, note.ownerUid, studioId));
      if (owners.get(note.ownerUid)) notes.push({ id: doc.id, note });
    }
    if (page.size < pageSize) break;
    // Include the ID in the cursor, even if the entire page contains identical deleted titles.
    page = await tx.get(query.startAfter(page.docs[page.size - 1]));
  }
  return { notes: notes
    .sort((a, b) => (b.note.updatedAt?.toMillis() || 0) - (a.note.updatedAt?.toMillis() || 0))
    .map(({ id, note }) => ({ id, title: note.title, teacher: text(note.teacher), equipment: text(note.equipment),
      date: text(note.date), goal: text(note.goal), moveCount: note.moveCount })) };
}

async function readCommon(tx: Transaction, studioId: string, id: string) {
  const note = (await tx.get(db.collection("sequenceNotes").doc(id))).data();
  if (!shared(note, id, studioId) || !await authorMatches(tx, note.ownerUid, studioId)) throw unavailable();
  let raw;
  try { raw = JSON.parse(note.payload); } catch { throw unavailable(); }
  if (raw?.id !== id || raw.schema !== "archive.sequence.v1" || raw.title !== note.title) throw unavailable();

  // Project the lesson, not the saved editor payload (private memo, audience, source, etc.).
  const images = new Map<string, Promise<string>>();
  async function image(hash: string) {
    const asset = (await tx.get(db.collection("sequenceNoteImages").doc(id + "_" + hash))).data();
    if (!asset || asset.ownerUid !== note!.ownerUid || asset.noteId !== id ||
        !/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/.test(text(asset.dataUrl)) || asset.dataUrl.length > 88000)
      throw unavailable();
    return text(asset.dataUrl);
  }
  const positions: Record<string, object[]> = {}, moves: Record<string, object[]> = {};
  for (const stage of stages) {
    const rows = raw.moves?.[stage], groups = raw.positions?.[stage] ?? [];
    if (!Array.isArray(rows) || rows.length > 30 || !Array.isArray(groups) || groups.length > 30) throw unavailable();
    positions[stage] = groups.map(g => ({ id: text(g?.id), label: text(g?.label), equipment: text(g?.equipment), kind: text(g?.kind) }));
    moves[stage] = await Promise.all(rows.map(async move => {
      if (!move || typeof move !== "object") throw unavailable();
      const hash = text(move.image);
      if (move.image && !/^[a-f0-9]{64}$/.test(hash)) throw unavailable();
      if (hash && !images.has(hash)) images.set(hash, image(hash));
      return { name: text(move.name), description: text(move.description), purpose: text(move.purpose),
        muscles: text(move.muscles), positionId: text(move.positionId), image: hash ? await images.get(hash) : "" };
    }));
  }
  return { state: { id, schema: raw.schema, title: note.title, teacher: text(raw.teacher),
    equipment: text(raw.equipment), equipmentOther: raw.equipment === "기타" ? text(raw.equipmentOther) : "", date: text(raw.date),
    duration: text(raw.duration), goal: text(raw.goal), cues: [0, 1, 2].map(i => text(raw.cues?.[i])), positions, moves } };
}

export async function getCoreCommonSequencesHandler(request: CallableRequest) {
  const staff = await requireStaff(request);
  if (staff.role !== "instructor") throw new AppError("PERMISSION_DENIED", "강사 전용 조회입니다.");
  const data = request.data;
  if (!data || typeof data !== "object" || Array.isArray(data) || Object.keys(data).some(key => key !== "id") ||
      ("id" in data && (typeof data.id !== "string" || !safeId.test(data.id)))) throw unavailable();
  // A single snapshot for visibility, author, content and current attachments, even during an edit.
  return db.runTransaction(async tx => {
    if (data.id) return readCommon(tx, staff.studioId, data.id);
    return listCommon(tx, staff.studioId);
  }, { readOnly: true });
}
