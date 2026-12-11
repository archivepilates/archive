export const INSTRUCTOR_SIGNUP_MEMO_FORMAT = 'professional_summary_v1';
export const INSTRUCTOR_SUMMARY_BACKFILL_SOURCE = 'instructor_signup_professional_summary_backfill';

const SENSITIVE = /(?:https?:|www\.|@|생년\s*월일|주민\s*등록|연락처|전화\s*번호|주소|병력|진단|임신|치료|(?:로|길)\s*\d+(?:-|\s|$)|\d+\s*동\s*\d+\s*호|\d{4}[.-]\d{1,2}[.-]\d{1,2}|\b\d{6,}\b|\b\d{2,4}[ .-]\d{3,4}[ .-]\d{4}\b)/iu;
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const BLANK = /^(?:[-–—]+|없음|미기재|해당\s*없음|n\/?a)$/iu;

function professionalText(value, max) {
  if (typeof value !== 'string' || value.length > 1000 || CONTROLS.test(value)) return '';
  const text = value.normalize('NFKC').replace(/\s+/gu, ' ').trim();
  if (!text || BLANK.test(text) || [...text].length > max || SENSITIVE.test(text) || /[<>]/u.test(text)) return '';
  return text;
}

// Use only the two signed professional fields; never infer credentials or read other answers into the memo.
export function instructorProfessionalSummaryLines(profile) {
  if (profile?.version !== 2 || profile.mode != null) return [];
  const affiliation = professionalText(profile.affiliation, 100);
  const career = professionalText(profile.career, 240);
  return [
    ...(affiliation ? [`소속: ${affiliation}`] : []),
    ...(career ? [`강사 경력 요약: ${career}`] : []),
  ];
}

export function instructorCompletionNativeMemo(content, profile, format) {
  if (format == null) return content;
  if (format !== INSTRUCTOR_SIGNUP_MEMO_FORMAT) throw new Error('Unknown instructor completion memo format');
  const lines = instructorProfessionalSummaryLines(profile);
  if (!lines.length) throw new Error('Instructor completion memo summary unavailable');
  return [content, ...lines].join('\n');
}
