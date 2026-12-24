import { getApp } from "firebase-admin/app";
import { logger } from "firebase-functions";
import { db } from "../config/firebase";
import { IparkingClient, iparkingAccountPoolJson, parseIparkingAccountPool } from "./iparkingClient";
import { inspect, kst, minute, since, step, type ObserverIO, type ObserverState, type Observation } from "./parkingObserverProof";

const project = "archive-pilates";
const jobs = db.collection("parkingDiscountJobs");
const status = db.doc("workLanes/parkingRecheckVerification/runs/current");

async function schedulerEvidence(due: number, now: number) {
  const token = await getApp().options.credential?.getAccessToken();
  if (!token) return null;
  const response = await fetch("https://logging.googleapis.com/v2/entries:list", {
    method: "POST", signal: AbortSignal.timeout(8000),
    headers: { Authorization: "Bearer " + token.access_token, "Content-Type": "application/json" },
    body: JSON.stringify({ resourceNames: ["projects/" + project], pageSize: 100,
      filter: 'resource.type="cloud_run_revision" AND resource.labels.service_name="scheduledcreateparkingdiscountjobs"' +
        ' AND logName="projects/archive-pilates/logs/run.googleapis.com%2Frequests" AND timestamp>="' +
        new Date(due).toISOString() + '" AND timestamp<="' + new Date(Math.min(now, due + 75 * minute)).toISOString() + '"' })
  });
  if (!response.ok) return null;
  const data = await response.json() as {entries?: {httpRequest?: {status?: number}}[]; nextPageToken?: string};
  return data.nextPageToken ? null : {runs: data.entries?.filter(e => e.httpRequest?.status === 200).length || 0};
}

async function docs(q: FirebaseFirestore.Query): Promise<FirebaseFirestore.DocumentData[]> {
  return (await q.get()).docs.map(d => ({...d.data(), id: d.id}));
}

// Only the receipt lookup is exposed to the proof routine, never the discount writer.
export async function readParkingProof(prior: Partial<ObserverState>, now: number) {
  let accounts: ReturnType<typeof parseIparkingAccountPool> | undefined;
  const io: ObserverIO = {
    async details(j, owner) {
      const vehicle = (await db.collection("parkingVehicles").doc(j.vehicleId).get()).data();
      const bookings = await docs(db.collection("bookings").where("lectureDate", "==", j.lessonDate)
        .where(owner, "==", j[owner]).select("bookingId", "lectureId", "studioId", "lectureDate", "lectureStartAt",
          "memberId", "staffId", "appStatus", "parkingStatus", "parkingReason", "parkingUpdatedAt",
          "parkingVehicleId", "isTest", "test", "testOnly", "lessonTitle"));
      const dayJobs = await docs(jobs.where("lessonDate", "==", j.lessonDate).where("carNumber", "==", j.carNumber));
      return {vehicle, bookings: bookings.filter(b => b.id === b.bookingId), dayJobs};
    },
    async readReceipt(attempt, car) {
      accounts ??= parseIparkingAccountPool(iparkingAccountPoolJson.value());
      const account = accounts.find(a => a.storeSeq === Number(attempt.storeSeq) && a.label === attempt.account);
      if (!account?.storeSeq) return null;
      return new IparkingClient(account).listAppliedDiscounts({storSeq:account.storeSeq,
        parkSeq:Number(car.parkSeq), inotSeq:Number(car.inotSeq), searchOption:1});
    }
  };
  const after = Math.max(since, (prior.cursor || since) - 48 * 60 * minute);
  const rows = await docs(jobs.where("createdAt", ">", new Date(after)).where("createdAt", "<=", new Date(now)));
  const result = await inspect(rows, io, now);
  result.scanned = rows.length;
  if (result.review?.due) {
    result.review.scheduler = await schedulerEvidence(result.review.due, now).catch(() => null);
  }
  return result;
}

export async function observeParkingRecheck(slot: number) {
  if (!Number.isFinite(slot) || slot < since || process.env.GCLOUD_PROJECT !== project) throw Error("Invalid observer context");
  const before = await status.get();
  const prior = before.data() || {};
  if (prior.done || prior.slot >= slot) return;
  const now = Date.now();
  let result: Observation;
  try {
    result = await readParkingProof(prior, now);
  } catch {
    result = { checked: kst(now), review: {reason: "source"} };
  }
  const next = step(prior, result, now);
  // A retry cannot advance the consecutive-failure count, or reopen a finished observation.
  const committed = await db.runTransaction(async tx => {
    const current = await tx.get(status);
    if (current.updateTime?.toMillis() !== before.updateTime?.toMillis() ||
        current.get("done") || current.get("slot") >= slot) return false;
    tx.set(status, {...next, slot});
    return true;
  });
  if (!committed) return;
  const log = next.review ? logger.warn : logger.info;
  log("Parking recheck observation", {scanned: next.scanned ?? null, eligible: next.eligible ?? null,
    verified: !!next.verified, done: !!next.done, reason: next.review?.reason || "", notice: next.notice || ""});
}
