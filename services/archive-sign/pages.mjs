import { hash, check } from "./pilot.mjs";
import { readFileSync } from "node:fs";
// Only a server-controlled version directory is accepted. Never derive file paths from the browser.
export function pinnedPages(root, catalog) {
  return (kind) => {
    const i = catalog.findIndex((x) => x.kind === kind);
    check(i >= 0 && catalog[i].pages?.length);
    return catalog[i].pages.map((digest, page) => {
      const bytes = readFileSync(new URL(i + "-" + page + ".png", root));
      check(hash(bytes) === digest, "양식 원본 변경");
      return bytes;
    });
  };
}
