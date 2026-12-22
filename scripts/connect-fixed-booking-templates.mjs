import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { archiveAutomationPath } from "./lib/archive-automation-paths.mjs";
import { makeLessonVideoSolapiRequest } from "./lib/lesson-video-notice-solapi.mjs";
import { auditFixedTemplates, connectFixedTemplates, readFixedConnection } from "./lib/fixed-booking-templates.mjs";

async function main([mode, ...extra]) {
  if (extra.length || !["--audit", "--connect", "--readback", "--check"].includes(mode)) throw Error("invalid_mode");
  const request = mode === "--check" ? undefined : makeLessonVideoSolapiRequest();
  if (mode === "--audit") return { approved: await auditFixedTemplates(request) };
  const require = createRequire(import.meta.url);
  const admin = require("../firebase/kangsain-functions/functions/node_modules/firebase-admin");
  const key = JSON.parse(readFileSync(archiveAutomationPath("secrets/google/archive-codex-operator.json"), "utf8"));
  if (key.project_id !== "archive-pilates" || key.client_email !== "archive-codex-operator@archive-pilates.iam.gserviceaccount.com" ||
      process.env.FIRESTORE_EMULATOR_HOST || process.env.GOOGLE_CLOUD_PROJECT && process.env.GOOGLE_CLOUD_PROJECT !== key.project_id ||
      process.env.GCLOUD_PROJECT && process.env.GCLOUD_PROJECT !== key.project_id)
    throw Error("wrong_target");
  const app = admin.initializeApp({ credential: admin.credential.cert(key), projectId: key.project_id }, "fixed-templates");
  try {
    const db = app.firestore();
    if (mode === "--check") {
      const { inspectFixedBookings } = await import("./lib/fixed-booking-watch.mjs");
      return await inspectFixedBookings({ db });
    }
    if (mode === "--readback") return { approved: await auditFixedTemplates(request),
      connectedAt: new Date(await readFixedConnection(db)).toISOString() };
    execFileSync(process.execPath, ["scripts/validate-release-branch-state.mjs", "--require-main-branch",
      "--require-origin-main"], { stdio: "pipe" });
    return await connectFixedTemplates({ db, request, serverTimestamp: () => admin.firestore.FieldValue.serverTimestamp() });
  } finally { await app.delete(); }
}

main(process.argv.slice(2)).then(result => console.log(JSON.stringify(result))).catch(error => {
  console.error(/^fixed_template_[a-z_]+$/.test(error.message) ? error.message : "fixed_connection_unconfirmed_check_readback");
  process.exitCode = 1;
});
