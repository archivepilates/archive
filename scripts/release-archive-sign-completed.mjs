import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { gzipSync } from "node:zlib";
import { isDeepStrictEqual } from "node:util";
import { pathToFileURL } from "node:url";
import { makeManifest, assertManifest } from "./release-e261017-classroom.mjs";

// One reviewed asset only. With no arguments inspect the live version and plan the diff.
// --public-check skips authenticated Hosting reads. Apply requires the exact version from the plan.
const SITE = "archive-pilates-core";
const notice = "/signatures/index.html";
const initialBefore =
  "54a94d04120118c00ebd0db876be2c6fc9ab18efc1e0791debc412f94abf89e0";
const initialAfter =
  "8254d8ed699cd44f221b481fd768a18fec64be3d0386195ed4c7d47cf4ccebdf";
const sha = (bytes) => createHash("sha256").update(bytes).digest("hex");
const validVersion = (value) =>
  /^sites\/archive-pilates-core\/versions\/[A-Za-z0-9_-]+$/.test(value || "");
const validRelease = (value) =>
  /^sites\/archive-pilates-core\/releases\/[A-Za-z0-9_-]+$/.test(value || "");
export function signManifest(
  files,
  hash,
  resource = "/signatures/sign/sign.js",
) {
  if (![notice, "/signatures/sign/sign.js"].includes(resource))
    throw Error("Invalid asset");
  const result = makeManifest(files, hash, resource);
  if (
    files.length !== Object.keys(result).length ||
    !isDeepStrictEqual(
      files.filter((f) => f.hash !== result[f.path]).map((f) => f.path),
      [resource],
    )
  )
    throw Error("Expected exactly one changed asset");
  return result;
}
export async function releaseSign(args) {
  const adminNotice = args[0] === "--admin-notice";
  if (adminNotice) args = args.slice(1);
  const resource = adminNotice ? notice : "/signatures/sign/sign.js";
  const before = adminNotice
    ? "803870ed9bb4501d7ee65b81edb2ae9abbc2a39c263c746617243f6f3f1412bb"
    : initialBefore;
  const after = adminNotice
    ? "1fb3b0ab9cff6780ad5136c268fe14c4697b6c803c8d0b8397126645c3891705"
    : initialAfter;
  const requested = args
    .find((arg) => arg.startsWith("--expected-version="))
    ?.slice(19);
  const apply = args.includes("--apply"),
    publicOnly = args.includes("--public-check");
  if (
    (publicOnly && args.length !== 1) ||
    ((apply || requested !== undefined) && !validVersion(requested)) ||
    new Set(args).size !== args.length ||
    args.some(
      (arg) =>
        ![
          "--public-check",
          "--apply",
          "--expected-version=" + requested,
        ].includes(arg),
    )
  )
    throw Error(
      "Use no arguments to plan or --apply --expected-version=sites/archive-pilates-core/versions/<id>",
    );
  const git = (args) =>
    execFileSync("git", args, {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "pipe"],
    }).trim();
  const root = git(["rev-parse", "--show-toplevel"]),
    commit = git(["rev-parse", "HEAD"]);
  const clean = () => {
    if (
      git(["branch", "--show-current"]) !== "main" ||
      git(["status", "--porcelain"]) ||
      git(["rev-parse", "HEAD"]) !== commit ||
      git(["rev-parse", "origin/main"]) !== commit
    )
      throw Error("Clean aligned main required");
  };
  if (apply) {
    git(["fetch", "origin", "main"]);
    clean();
  }

  const file = path.join(root, "core" + resource);
  const source = fs.readFileSync(file);
  if (sha(source) !== after) throw Error("Reviewed asset changed");
  const verifyLive = async (hash) => {
    for (const origin of [
      "https://core.archivepilates.com",
      "https://archive-pilates-core.web.app",
    ]) {
      const r = await fetch(origin + resource, {
        cache: "no-store",
        redirect: "error",
        signal: AbortSignal.timeout(30000),
      });
      if (!r.ok || sha(Buffer.from(await r.arrayBuffer())) !== hash)
        throw Error(
          "Live asset mismatch on " + origin + "; reconcile before retry",
        );
    }
  };
  await verifyLive(before);
  const diff = { path: resource, priorSha256: before, reviewedSha256: after };
  if (publicOnly) return { mode: "public-check", diff };
  if (apply) {
    git(["ls-files", "--error-unmatch", "core" + resource]);
    execFileSync(
      process.execPath,
      [
        "scripts/validate-release-branch-state.mjs",
        "--require-main-branch",
        "--require-origin-main",
      ],
      { cwd: root, stdio: "inherit" },
    );
    execFileSync("npm", ["run", "validate:archive-core-hosting"], {
      cwd: root,
      stdio: "inherit",
    });
    clean();
  }
  const token = execFileSync(
    "gcloud",
    [
      "auth",
      "print-access-token",
      "--account=archive-codex-operator@archive-pilates.iam.gserviceaccount.com",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  const request = async (resource, method = "GET", body) => {
    if (!apply && method !== "GET") throw Error("Read-only plan");
    const response = await fetch(
      "https://firebasehosting.googleapis.com/v1beta1/" + resource,
      {
        method,
        redirect: "error",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/json",
        },
        body: body === undefined ? undefined : JSON.stringify(body),
        signal: AbortSignal.timeout(60000),
      },
    );
    if (!response.ok) throw Error(`Hosting ${method} ${response.status}`);
    return response.json();
  };
  const latest = async () =>
    (await request(`sites/${SITE}/releases?pageSize=1`)).releases?.[0];
  const filesFor = async (version) => {
    let cursor;
    const files = [],
      seen = new Set();
    do {
      const result = await request(
        `${version}/files?pageSize=1000${cursor ? "&pageToken=" + encodeURIComponent(cursor) : ""}`,
      );
      if (!Array.isArray(result.files))
        throw Error("Incomplete baseline files");
      files.push(...result.files);
      cursor = result.nextPageToken;
      if (cursor) {
        if (typeof cursor !== "string" || seen.has(cursor))
          throw Error("Invalid cursor");
        seen.add(cursor);
      }
    } while (cursor);
    return files;
  };

  const baseline = await latest(),
    expected = requested ?? baseline?.version?.name;
  if (
    !validRelease(baseline?.name) ||
    !validVersion(expected) ||
    baseline?.version?.name !== expected
  )
    throw Error("Baseline changed");
  const version = await request(expected),
    files = await filesFor(expected);
  if (
    !version.config ||
    version.name !== expected ||
    version.status !== "FINALIZED"
  )
    throw Error("Finalized baseline required");
  if (
    !version.config.rewrites?.some(
      (r) =>
        r.run?.serviceId === "archive-sign" &&
        r.run?.region === "asia-northeast3" &&
        (r.glob || r.source) === "/api/archive-sign",
    )
  )
    throw Error("Missing signing service rewrite");
  const bytes = gzipSync(source, { level: 9 }),
    hash = sha(bytes);
  const manifest = signManifest(files, hash, resource);
  const evidence = {
    site: SITE,
    sourceCommit: commit,
    baselineVersion: expected,
    baselineRelease: baseline.name,
    changedPaths: [resource],
    diff,
    fileCount: files.length,
    unchangedFileCount: files.length - 1,
    configSha256: sha(JSON.stringify(version.config)),
    memberDispatch: false,
    mode: apply ? "apply" : "plan",
  };
  if (!apply) return evidence;
  const dir = path.join(
    root,
    adminNotice
      ? "artifacts/archive-sign/core-notice-release"
      : "artifacts/archive-sign/core-completed-release",
  );
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  const stat = fs.lstatSync(dir);
  if (
    !stat.isDirectory() ||
    stat.isSymbolicLink() ||
    stat.mode & 0o077 ||
    stat.uid !== process.getuid()
  )
    throw Error("Private receipt directory required");
  const receipt = path.join(dir, "hosting-release.json");
  if (fs.existsSync(receipt))
    throw Error("Prior intent requires reconciliation");
  const save = () => {
    const fd = fs.openSync(receipt + ".tmp", "wx", 0o600);
    try {
      fs.writeFileSync(fd, JSON.stringify(evidence, null, 2));
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(receipt + ".tmp", receipt);
  };
  const lock = path.join(
      os.homedir(),
      `ArchiveIN/automation/locks/firebase-hosting-${SITE}.lock`,
    ),
    fd = fs.openSync(lock, "wx", 0o600);
  try {
    const unchanged = async () => {
      clean();
      const now = await latest();
      if (now?.name !== baseline.name || now?.version?.name !== expected)
        throw Error("Concurrent release");
      if (sha(fs.readFileSync(file)) !== after) throw Error("Source changed");
    };
    if (fs.existsSync(receipt)) throw Error("Prior intent appeared");
    await unchanged();
    evidence.versionIntentAt = new Date().toISOString();
    save();
    const created = await request(`sites/${SITE}/versions`, "POST", {
      config: version.config,
    });
    if (!validVersion(created.name) || created.name === expected)
      throw Error("Invalid created version");
    evidence.createdVersion = created.name;
    save();
    const result = await request(`${created.name}:populateFiles`, "POST", {
        files: manifest,
      }),
      allowed = new Map([[hash, bytes]]);
    const needed = result.uploadRequiredHashes ?? [];
    if (!Array.isArray(needed) || needed.some((hash) => !allowed.has(hash)))
      throw Error("Unexpected required upload");
    for (const hash of new Set(needed)) {
      const url = new URL(result.uploadUrl);
      if (
        url.origin !== "https://upload-firebasehosting.googleapis.com" ||
        url.username ||
        url.password ||
        url.search ||
        url.hash
      )
        throw Error("Unexpected upload host");
      const r = await fetch(url.href + "/" + hash, {
        method: "POST",
        redirect: "error",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": "application/octet-stream",
        },
        body: allowed.get(hash),
        signal: AbortSignal.timeout(60000),
      });
      if (!r.ok) throw Error("Upload failed; no replay");
    }
    assertManifest(await filesFor(created.name), manifest);
    if (
      !isDeepStrictEqual((await request(created.name)).config, version.config)
    )
      throw Error("Config changed");
    await unchanged();
    await request(created.name + "?updateMask=status", "PATCH", {
      status: "FINALIZED",
    });
    await unchanged();
    await verifyLive(before);
    await unchanged();
    evidence.releaseIntentAt = new Date().toISOString();
    save();
    const released = await request(
      `sites/${SITE}/releases?versionName=${created.name}`,
      "POST",
      { message: `Archive Sign ${resource} only (${commit.slice(0, 12)})` },
    );
    if (!validRelease(released.name)) throw Error("Invalid release receipt");
    evidence.releaseName = released.name;
    save();
    const current = await latest();
    if (
      current?.name !== released.name ||
      current?.version?.name !== created.name
    )
      throw Error("Release outcome requires reconciliation");
    for (let i = 0; ; i++) {
      try {
        await verifyLive(after);
        break;
      } catch (error) {
        if (i >= 6) throw error;
        await new Promise((resolve) => setTimeout(resolve, 3000));
      }
    }
    assertManifest(await filesFor(created.name), manifest);
    if (
      !isDeepStrictEqual((await request(created.name)).config, version.config)
    )
      throw Error("Final config changed");
    evidence.verifiedAt = new Date().toISOString();
    evidence.unchangedFilesVerified = true;
    save();
    return evidence;
  } finally {
    fs.closeSync(fd);
    fs.unlinkSync(lock);
  }
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
)
  releaseSign(process.argv.slice(2))
    .then((result) => console.log(JSON.stringify(result, null, 2)))
    .catch((error) => {
      console.error(error.message);
      process.exitCode = 1;
    });
