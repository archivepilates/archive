import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// Check the static inbox before and after release. The heading's wording is editorial.
export function missingCoreHomeWork(html) {
  const markup = html.replace(/<!--[\s\S]*?-->|<(script|style)\b[^>]*>[\s\S]*?<\/\1>/gi, "");
  const inbox = markup.match(/<section\b[^>]*\saria-labelledby="coreTodayTitle"[^>]*>([\s\S]*?)<\/section>/)?.[1];
  if (!inbox) return ['aria-labelledby="coreTodayTitle"'];
  const missing = [];
  const title = inbox.match(/<h[1-6]\b[^>]*\sid="coreTodayTitle"[^>]*>([\s\S]*?)<\/h[1-6]>/)?.[1];
  if (!title?.replace(/<[^>]*>/g, "").trim()) missing.push("coreTodayTitle");
  if (!/<[ou]l\b[^>]*\sid="homeDecisionList"/.test(inbox)) missing.push('id="homeDecisionList"');
  const filters = inbox.match(/<div\b[^>]*\sid="homeDeskFilters"[^>]*>([\s\S]*?)<\/div>/)?.[1];
  if (!filters) return [...missing, 'id="homeDeskFilters"'];
  const buttons = filters.match(/<button\b[^>]*>/gi) || [];
  for (const key of ["all", "messages", "inquiries", "contracts"]) {
    const marker = `data-home-work-filter="${key}"`;
    if (!buttons.some(button => button.split(/[\s>]+/).includes(marker) && /\saria-controls="homeDecisionList"/.test(button))) {
      missing.push(marker);
    }
  }
  return missing;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const missing = missingCoreHomeWork(readFileSync(process.argv[2], "utf8"));
  if (missing.length) {
    console.error("ARCHIVE CORE home work check failed:", missing.join(", "));
    process.exitCode = 1;
  }
}
