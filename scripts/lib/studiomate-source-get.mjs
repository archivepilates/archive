const ATTEMPT_MS = 15_000;
const DEADLINE = Symbol("deadline");
const RETRYABLE = new Set(["connect", "reset", "timeout", "http_502", "http_503", "http_504"]);
const TIMEOUT_CODES = new Set(["ETIMEDOUT", "UND_ERR_CONNECT_TIMEOUT", "UND_ERR_HEADERS_TIMEOUT", "UND_ERR_BODY_TIMEOUT"]);

function failure(code) {
  return Object.assign(new Error(code), { code });
}

// Abort alone cannot settle a stalled reader or a callback that ignores its signal.
async function bounded(start, ms) {
  let timer;
  const deadline = new Promise((_, reject) => {
    timer = setTimeout(() => reject(DEADLINE), ms);
  });
  try {
    return await Promise.race([start(), deadline]);
  } finally {
    clearTimeout(timer);
  }
}

function transportReason(error, readingBody) {
  if (error === DEADLINE) return "timeout";
  if (readingBody && error instanceof SyntaxError) return "invalid_json";
  const fallback = readingBody ? "body_failed" : "request_failed";
  for (const source of [error, error?.cause]) {
    if (source?.name === "AbortError" || source?.status != null || source?.statusCode != null) return fallback;
  }
  const code = error?.code ?? error?.cause?.code;
  if (TIMEOUT_CODES.has(code) || error?.name === "TimeoutError") return "timeout";
  if (code === "ECONNRESET") return "reset";
  if (code === "ECONNREFUSED") return "connect";
  return fallback;
}

function rows(value) {
  return Array.isArray(value) && value.every(row => row !== null && typeof row === "object" && !Array.isArray(row));
}

function validPage(stage, data) {
  if (stage === "deleted_classes") {
    return rows(data?.lectures) && data.lectures.every(row => row.bookings == null || rows(row.bookings));
  }
  const page = data?.bookings;
  const last = page?.last_page;
  // Never silently truncate a paged export by assuming a missing page count means one.
  return rows(page?.data) && (typeof last === "number" || (typeof last === "string" && /^[1-9]\d*$/.test(last)))
    && Number.isSafeInteger(Number(last)) && Number(last) > 0;
}

async function attempt(fetchOnce, stage) {
  const controller = new AbortController();
  let readingBody = false;
  try {
    const result = await bounded(async () => {
      const response = await fetchOnce(controller.signal);
      if (!(response instanceof Response)) return { reason: "invalid_response" };
      const status = response.status;
      if (controller.signal.aborted || response.redirected || status !== 200) {
        response.body?.cancel().catch(() => {});
        if (!Number.isInteger(status) || status < 100 || status > 599) return { reason: "invalid_response" };
        if (response.redirected || (status >= 300 && status < 400)) return { reason: "redirect" };
        return { reason: `http_${status}` };
      }
      readingBody = true;
      const data = await response.json();
      return validPage(stage, data) ? { data } : { reason: "schema" };
    }, ATTEMPT_MS);
    if (result.reason) controller.abort();
    return result;
  } catch (error) {
    controller.abort();
    return { reason: transportReason(error, readingBody) };
  }
}

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));

// The caller owns the existing GET, including redirect: "error", and must forward the signal.
export async function readStudioMateExportPage(fetchOnce, { stage, sleep = wait } = {}) {
  if (stage !== "reservations" && stage !== "deleted_classes") throw failure("studiomate_source_invalid_stage");
  const prefix = `${stage}_get_`;
  let result = await attempt(fetchOnce, stage);
  if (RETRYABLE.has(result.reason)) {
    try {
      await bounded(() => sleep(250 + Math.floor(Math.random() * 251)), 1_000);
    } catch {
      throw failure(prefix + "delay_failed");
    }
    result = await attempt(fetchOnce, stage);
  }
  if (result.reason) throw failure(prefix + result.reason);
  return result.data;
}
