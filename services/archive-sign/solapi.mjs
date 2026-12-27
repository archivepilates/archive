import { createLessonVideoSolapiTransport } from "../../scripts/lib/lesson-video-notice-solapi.mjs";
import { check } from "./pilot.mjs";
// Not a dispatch entry point. Inject only into alimtalk after template and operator approval.
export function singleSubmission({ key, apiSecret, fetcher = fetch }) {
  check(key && apiSecret);
  const request = createLessonVideoSolapiTransport({
    key,
    apiSecret,
    fetcher: (url, init) => fetcher(url, { ...init, redirect: "error" }),
  });
  return async (body) => {
    const message = body?.messages?.[0];
    check(
      body?.messages?.length === 1 &&
        message.type === "ATA" &&
        message.kakaoOptions?.disableSms === true &&
        body.allowDuplicates === false &&
        body.strict === true,
    );
    return request("/messages/v4/send-many/detail", "POST", body, {
      retryRead: false,
    });
  };
}
