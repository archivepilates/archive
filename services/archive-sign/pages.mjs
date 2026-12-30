import { hash, check } from "./pilot.mjs";
import { readFileSync } from "node:fs";
const revision = JSON.parse(
  readFileSync(
    new URL(
      "../../firebase/kangsain-functions/functions/src/alimtalk/instructorSignTerms.json",
      import.meta.url,
    ),
  ),
);
check(
  revision.version === "31-inline-2" && /^[a-f0-9]{64}$/.test(revision.page2),
);
// Only a server-controlled version directory is accepted. Never derive file paths from the browser.
export function pinnedPages(root, catalog) {
  return (kind, version) => {
    if (kind === "instructor" && version !== undefined)
      check(
        ["31", "draft-31-inline-1", "31-inline-1", revision.version].includes(
          version,
        ),
        "미등록 가입서 버전",
      );
    const i = catalog.findIndex((x) => x.kind === kind);
    check(i >= 0 && catalog[i].pages?.length);
    return catalog[i].pages.map((digest, page) => {
      const updated =
        kind === "instructor" && version === revision.version && page === 1;
      const file = updated ? "8-1-31-inline-2.png" : i + "-" + page + ".png";
      const bytes = readFileSync(new URL(file, root));
      if (updated) digest = revision.page2;
      check(hash(bytes) === digest, "양식 원본 변경");
      return bytes;
    });
  };
}
