import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";
import { missingCoreHomeWork } from "./validate-core-home-work.mjs";

// Only check static markup here. Do not accept selectors inside scripts or comments
// as proof of a working entry point, or treat an aria-controls reference as an ID.
const anchors = {
  "core/index.html": ["homeDeskDate", "renewalPipelineList", "parkingRegistrationForm", "pricingInquiryForm", "pricingInquiryHistoryPanel", "recommendedMealProgramForm", "recommendedMealHistoryPanel"],
  "core/automation/index.html": ["automationHealthList", "automationList"],
  "core/business/index.html": ["ticketLiabilityPrivateAverage", "ticketLiabilityPrivateAverageBasis", "ticketLiabilityTableBody"],
  "core/center-management/index.html": [],
  "core/climate/index.html": [],
  "core/content/index.html": ["instagramApprovalList", "instagramDraftForm", "instagramHistoryList"],
  "core/imports/index.html": ["importsTable", "qualityList"],
  "core/inquiries/index.html": ["request-list", "detail-title", "refresh-list"],
  "core/instructor-lessons/index.html": ["instructorLessonScheduleSummary", "instructorLessonScheduleList", "instructorLessonScheduleDetail", "instructorLessonRegistrationList"],
  "core/lessons/index.html": ["lessonsTodayList", "lessonsInstructorList", "lessonsDeletedList"],
  "core/member-registration/index.html": ["memberRegistrationFilters", "memberRegistrationTypeFilters", "memberRegistrationList"],
  "core/members/index.html": ["memberSearchInput", "membersTable", "memberPagination"],
  "core/members/detail/index.html": ["memberDetailPrimaryAction", "memberDetailTicketsList"],
  "core/messages/index.html": ["messagesDecisionList", "messagesTemplateList", "messagesSendList"],
  "core/private/index.html": ["privateScopeTabs", "privateInstructorPendingList", "privateProgressList"],
  "core/recommended-meals/index.html": ["mealReviewStages", "mealSurveySummary", "mealGenerateButton"],
  "core/signatures/index.html": ["issue", "review", "filters", "rows", "detail"],
  "core/signatures/sign/index.html": ["identity", "document", "terms", "fields", "pads"],
  "core/refunds/index.html": ["refundLookupForm", "refundCalculationForm", "refundConfirmCheck", "refundCaseList"],
  "core/rules/index.html": ["video-watch", "social-content", "refunds", "welcome", "cloud-cost", "staff-evaluation", "parking", "alimtalk"],
  "core/sequence/index.html": [],
  "core/sequence/studio.html": ["sequenceReader"],
  "core/settings/index.html": [],
  "core/staff/index.html": ["staffHrList", "staffEvaluationChart"],
  "core/staff/evaluation/index.html": ["evaluationQuizQuestions"],
  "core/video-analytics/index.html": ["videoWatchBuyerList", "videoWatchBuyersTitle", "videoWatchMemberHistory", "videoWatchContentType"],
};
export const coreMenuFiles = Object.keys(anchors);

const externalTools = {
  imweb: "https://archivepilates.imweb.me/admin",
  gmail: "https://mail.google.com/mail/?authuser=home@archivepilates.com",
  smartplace: "https://new.smartplace.naver.com/",
  studiomate: "https://arcpilates.studiomate.kr/",
};

function hasLabel(source) {
  return /[\p{L}\p{N}]/u.test(source.replace(/<[^>]*>|&(?:nbsp|#160);/gi, ""));
}

export function missingCoreMenu(file, html) {
  if (!Object.hasOwn(anchors, file)) throw new Error("Unknown CORE page: " + file);
  const scripts = [];
  const markup = html.replace(/<!--[\s\S]*?-->|<(script|style|template)\b[^>]*>[\s\S]*?<\/\1\s*>/gi, (raw, tag) => {
    if (tag === "script") scripts.push(raw.slice(0, raw.indexOf(">") + 1));
    return "";
  });
  const main = markup.match(/<main\b[^>]*>([\s\S]*?)<\/main>/i)?.[1];
  if (!main) return ["main"];
  const missing = [];
  if (!hasLabel(markup.match(/<title\b[^>]*>([\s\S]*?)<\/title>/i)?.[1] || "")) missing.push("title");
  const localEntry = file === "core/signatures/index.html" ? "admin.js"
    : file === "core/signatures/sign/index.html" ? "sign.js" : "";
  const entry = localEntry || (file === "core/inquiries/index.html" ? "member-inquiries.js" : "app.js");
  if (file !== "core/sequence/studio.html" && !scripts.some(script => {
    const src = script.match(/\ssrc=["']([^"'?#]+)/)?.[1];
    return /\stype=["']module["']/.test(script) && src === (localEntry || pathToEntry(file, entry));
  })) missing.push(entry);
  const page = file === "core/sequence/studio.html" ? markup : main;
  const tags = [...page.matchAll(/<([a-z][\w-]*)\b[^>]*>/gi)].map(match => ({
    tag: match[1].toLowerCase(), start: match.index, end: match.index + match[0].length,
    attrs: Object.fromEntries([...match[0].matchAll(/\s+([\w:-]+)(?:\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+)))?/g)]
      .map(([, key, double, single, bare]) => [key.toLowerCase(), double ?? single ?? bare ?? ""])),
  }));
  function requireTag(tag, attrs, labeled = false) {
    const found = tags.filter(t => (!tag || t.tag === tag) &&
      Object.entries(attrs).every(([key, value]) => value === true ? Object.hasOwn(t.attrs, key) : t.attrs[key] === value));
    const el = found[0];
    const end = labeled && el ? page.indexOf("</" + el.tag + ">", el.end) : -1;
    if (!el || found.length !== 1 || (labeled && (end < 0 || !hasLabel(page.slice(el.end, end))))) {
      missing.push([tag, ...Object.entries(attrs).map(([k, v]) => v === true ? k : k + '="' + v + '"')].filter(Boolean).join(" "));
    }
    return el;
  }
  function requireFormControl(form, tag, attrs, labeled = false) {
    const control = requireTag(tag, attrs, labeled);
    if (form && control && (control.start < form.end || control.end > page.indexOf("</form>", form.end))) {
      missing.push(attrs.id + " outside " + form.attrs.id);
    }
    return control;
  }
  for (const id of anchors[file]) requireTag("", { id });
  // These two shells mount the actual title in the checklist renderer or editor.
  if (!["core/center-management/index.html", "core/sequence/index.html"].includes(file)) requireTag("h1", {}, true);
  switch (file) {
    case "core/index.html":
      missing.push(...missingCoreHomeWork(markup));
      for (const [key, href] of Object.entries(externalTools)) {
        const link = requireTag("a", { "data-external-tool": key, href, target: "_blank", rel: "noopener noreferrer" }, true);
        if (!link) continue;
        const label = link.attrs["aria-label"] || "";
        const text = page.slice(link.end, page.indexOf("</a>", link.end)).match(/<span\b[^>]*>([^<]+)<\/span>/)?.[1]?.trim();
        if (!text || !label.includes(text) || !/새\s*(창|탭)/.test(label)) missing.push(key + " accessible new window label");
      }
      for (const id of ["renewalPipeline", "parkingTools", "pricingInquiry", "recommendedMealProgram"]) {
        const panel = requireTag("details", { id });
        const summary = panel && page.slice(panel.end).match(/^\s*<summary\b[^>]*>([\s\S]*?)<\/summary>/)?.[1];
        // The count or hint next to the caption cannot replace the caption.
        const caption = summary?.match(/<strong\b[^>]*>([\s\S]*?)<\/strong>/)?.[1];
        if (!caption || !hasLabel(caption)) missing.push(id + " summary");
      }
      requireTag("button", { id: "pricingInquiryHistoryToggle", "aria-controls": "pricingInquiryHistoryPanel" }, true);
      requireTag("a", { href: "./member-registration/" }, true);
      requireTag("a", { href: "./recommended-meals/" }, true);
      break;
    case "core/center-management/index.html":
      requireTag("section", { "data-cleaning-checklist": true });
      break;
    case "core/content/index.html":
      if (!/<dialog\b[^>]*\sid="instagramPreviewDialog"/.test(markup)) missing.push("instagramPreviewDialog");
      break;
    case "core/climate/index.html":
      requireTag("section", { "data-climate-devices": true });
      break;
    case "core/settings/index.html":
      if (!/<a\b(?=[^>]*\shref="\.\/")(?=[^>]*\sdata-section="settings")[^>]*>/.test(markup)) missing.push("settings self link");
      requireTag("div", { class: "ops-board" });
      break;
    case "core/sequence/index.html": {
      const studio = requireTag("iframe", { "data-sequence-studio": true, "data-src": true });
      if (studio && studio.attrs["data-src"].split(/[?#]/)[0] !== "./studio.html") missing.push("studio.html");
      break;
    }
    case "core/sequence/studio.html":
      requireTag("button", { id: "saveRecord" }, true);
      break;
    case "core/rules/index.html":
      requireTag("a", { href: "https://arcpilates.studiomate.kr/users/create", target: "_blank", rel: "noopener noreferrer" }, true);
      break;
    case "core/member-registration/index.html":
      requireTag("a", { href: "https://arcpilates.studiomate.kr/users/create", target: "_blank", rel: "noopener noreferrer" }, true);
      for (const type of ["first", "renewal", "unclassified", "all"]) {
        requireTag("button", { "data-member-registration-type": type, "aria-controls": "memberRegistrationList" }, true);
      }
      break;
    case "core/instructor-lessons/index.html": {
      requireTag("h2", { id: "instructorLessonScheduleHeading" }, true);
      requireTag("a", { href: "https://www.eformsign.com/", target: "_blank", rel: "noopener noreferrer" }, true);
      const form = requireTag("form", { id: "instructorLessonRegistrationForm" });
      requireFormControl(form, "button", { id: "instructorLessonRegistrationSubmit", type: "submit" }, true);
      for (const id of ["instructorLessonPaymentConfirmed", "instructorLessonSeatConfirmed"]) {
        const box = requireFormControl(form, "input", { id, type: "checkbox", required: true });
        if (box) {
          const start = page.lastIndexOf("<label", box.start);
          const end = page.indexOf("</label>", box.end);
          if (start < 0 || end < 0 || page.lastIndexOf("</label>", box.start) > start ||
              !hasLabel(page.slice(start, end))) missing.push(id + " label");
        }
      }
      break;
    }
    case "core/staff/index.html":
      requireTag("a", { href: "https://in.archivepilates.com/instructor-evaluation/", target: "_blank", rel: "noopener noreferrer" }, true);
      break;
    case "core/staff/evaluation/index.html": {
      const form = requireTag("form", { id: "instructorEvaluationQuizForm" });
      requireFormControl(form, "button", { id: "evaluationQuizSubmit", type: "submit" }, true);
      break;
    }
    case "core/recommended-meals/index.html":
      requireTag("input", { id: "mealReviewAcknowledged", type: "checkbox" });
      requireTag("button", { id: "mealSendButton", type: "button" }, true);
      break;
    case "core/signatures/index.html":
      requireTag("input", { id: "query", type: "search" });
      requireTag("form", { id: "issue", hidden: true });
      break;
    case "core/signatures/sign/index.html":
      for (const id of ["request", "sign", "withdraw"]) requireTag("button", { id }, true);
      requireTag("input", { id: "consent", type: "checkbox" });
      break;
    case "core/refunds/index.html":
      requireTag("select", { id: "refundTicketKind", required: true, disabled: true });
      for (const id of ["refundCountUsage", "refundPeriodRemaining"]) requireTag("strong", { id });
      break;
    case "core/video-analytics/index.html":
      requireTag("h2", { id: "videoWatchViewTitle" }, true);
      for (const type of ["paid", "student_share"]) {
        requireTag("button", { type: "button", "data-video-content-type": type, "aria-pressed": String(type === "paid") }, true);
      }
      break;
    case "core/business/index.html": {
      const head = page.match(/<thead\b[^>]*>((?:(?!<\/thead>)[\s\S])*)<\/thead>\s*<tbody\b[^>]*\sid="ticketLiabilityTableBody"/)?.[1];
      const columns = [...(head || "").matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g)];
      if (columns.length !== 6 || columns.some(match => !hasLabel(match[1]))) missing.push("ticketLiabilityTableBody headers");
      break;
    }
  }
  return missing;
}

function pathToEntry(file, entry) {
  const prefix = "../".repeat(file.split("/").length - 2) || "./";
  return prefix + "assets/" + entry;
}

export function missingPrivateStages(source) {
  const renderer = source.match(/function renderPrivateSessions\([^)]*\)\s*\{([\s\S]*?)\n\}/)?.[1] || "";
  const stages = {
    recording: "groups.recording",
    preparing: "[...groups.preparing,...groups.needs_review]",
    report_review: "groups.report_review",
    delivered: "groups.delivered",
  };
  const rows = [...renderer.matchAll(/\["(\w+)",\s*"([^"\n]+)",\s*(.+?)\],?\s*$/gm)];
  return Object.keys(stages).filter(key => !rows.some(([, id, label, group]) =>
    id === key && hasLabel(label) && group.replace(/\s/g, "") === stages[key]));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [, , file, path] = process.argv;
  const missing = missingCoreMenu(file, readFileSync(path, "utf8"));
  if (missing.length) {
    console.error(file + " missing CORE controls:", missing.join(", "));
    process.exitCode = 1;
  }
}
