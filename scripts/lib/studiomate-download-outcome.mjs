const NORMAL_EVENT_MS = 120_000;
const MEMBER_DOWNLOAD_TIMEOUT_MS = NORMAL_EVENT_MS + 60_000;
const ACTIVE_EXPORT_GRACE_MS = 60_000;

export class MemberDownloadError extends Error {
  constructor(reason) {
    super(`member_download_${reason}`);
    this.code = this.message;
  }
}

export function memberResponseFailure(status) {
  if (status === 401) return "session_lost";
  if (status === 403) return "access_denied";
  if (status === 429) return "rate_limited";
  if (status >= 500) return "provider_unavailable";
  if (status >= 400) return "response_failed";
  return null;
}

const loginPath = /\/(?:login|signin)\/?$/i;

export async function confirmMemberDownload(page, button) {
  const { origin, pathname } = new URL(page.url());
  if (loginPath.test(pathname)) throw new MemberDownloadError("session_lost");
  const frame = page.mainFrame();
  const started = Promise.withResolvers();
  const stopped = Promise.withResolvers();
  const stop = (reason) => stopped.reject(new MemberDownloadError(reason));
  let downloading = false;
  let late = false;
  let phase = "confirmation_failed";
  const listeners = {
    download(item) {
      if (downloading) return stop("ambiguous");
      downloading = true;
      started.resolve({ item, late });
    },
    response(response) {
      // No verified export endpoint. Only the member list's main document
      // can establish an HTTP failure here, never background service traffic.
      try {
        const failure = memberResponseFailure(response.status());
        if (!failure || !response.request().isNavigationRequest() || response.frame() !== frame) return;
        const url = new URL(response.url());
        if (url.origin === origin && url.pathname === "/users") stop(failure);
      } catch { /* A detached frame is not confirmed export evidence. */ }
    },
    framenavigated(target) {
      if (target !== frame) return;
      const url = URL.parse(target.url());
      if (url?.origin !== origin || url.pathname !== pathname) stop("session_lost");
    },
    close: () => stop("page_closed"),
    crash: () => stop("page_closed"),
  };

  // Sample before the deadline: a stalled DOM probe cannot extend it. A busy
  // same-page export can finish the original click; never submit a second one.
  let busy = false;
  const probe = setTimeout(async () => {
    if (downloading || pathname !== "/users") return;
    try {
      busy = await page.evaluate(() =>
        !document.querySelector('input[type="password"]') &&
        [...document.querySelectorAll(".el-loading-mask")].some(el => el.getClientRects().length > 0));
    } catch { /* An unavailable page does not qualify for more time. */ }
  }, MEMBER_DOWNLOAD_TIMEOUT_MS - 5_000);
  const normalTimer = setTimeout(() => { late = true; }, NORMAL_EVENT_MS);
  const expire = () => stop(downloading ? "transfer_timeout" : "timeout");
  let timer = setTimeout(() => {
    if (downloading || !busy) return expire();
    timer = setTimeout(expire, ACTIVE_EXPORT_GRACE_MS);
  }, MEMBER_DOWNLOAD_TIMEOUT_MS);
  try {
    for (const [event, handler] of Object.entries(listeners)) page.on(event, handler);
    const [event] = await Promise.race([
      stopped.promise,
      Promise.all([started.promise, button.click({ timeout: 10_000, noWaitAfter: true })]),
    ]);
    phase = "transfer_failed";
    // Keep the importer's ordinary formats. Only extend the event window for
    // the native name seen in prepare-studiomate-member-usage-backfill-dry-run.mjs.
    const download = event.item;
    const name = download.suggestedFilename();
    if (!/\.(?:xlsx?|csv)$/i.test(name) || (event.late && !/^회원목록_\d+_\d+\.xlsx$/u.test(name))) {
      throw new MemberDownloadError("unexpected_file");
    }
    const failure = await Promise.race([stopped.promise, download.failure()]);
    if (failure !== null) throw new MemberDownloadError("transfer_failed");
    return download;
  } catch (error) {
    if (error instanceof MemberDownloadError) throw error;
    throw new MemberDownloadError(phase);
  } finally {
    clearTimeout(probe);
    clearTimeout(normalTimer);
    clearTimeout(timer);
    for (const [event, handler] of Object.entries(listeners)) page.off(event, handler);
  }
}
