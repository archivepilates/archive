export const INSTRUCTOR_SIGNUP_MEMO_FORMAT = 'professional_summary_v1';
export const INSTRUCTOR_SUMMARY_BACKFILL_SOURCE = 'instructor_signup_professional_summary_backfill';

const SENSITIVE = /(?:https?:|www\.|@|생년\s*월일|주민\s*등록|연락처|전화\s*번호|주소|병력|진단|임신|치료|복용|질환|질병|병원|수술|부상|디스크|장애|(?:로|길)\s*\d+(?:-|\s|$)|\d+\s*동\s*\d+\s*호|\d{4}(?:[.-]|년\s*)\d{1,2}(?:[.-]|월\s*)\d{1,2}|\b\d{6,}\b|\b\d{2,4}[ .()-]+\d{3,4}[ .()-]+\d{4}\b)/iu;
const CONTROLS = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/u;
const BLANK = /^(?:[-–—]+|없음|없습니다|없어요|미기재|해당\s*없음|n\/?a|x)$/iu;
const ORGANIZATION = /^(?:프리랜서|독립 강사|개인 사업자|[\p{L} &·]{0,54}(?:필라테스|pilates|스튜디오|studio|센터|center|아카데미|academy|협회|클럽|club|체육관|gym|대학교)(?: [\p{L}]{1,10}(?:점|지점|본점))?)$/iu;
const CAREER = /^(?:(?:경력|강사 경력|필라테스(?: 강사)?|기구 필라테스|매트 필라테스|개인 수업|그룹 수업|듀엣 수업|강사|티칭)(?::\s*| ))?(?:신입|(?:약 )?(?:[1-9]\d?년(?: ?(?:[1-9]|1[01])개월)?|(?:[1-9]|1[01])개월)(?: ?(?:차|이상|정도))?)$/u;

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
  const career = professionalText(profile.career, 240).split(/[,;/·]/u).map(part => part.trim());
  return [
    ...(ORGANIZATION.test(affiliation) ? [`소속: ${affiliation}`] : []),
    ...(career.length <= 3 && career.every(part => CAREER.test(part)) ? [`강사 경력 요약: ${career.join(' · ')}`] : []),
  ];
}

export function instructorCompletionNativeMemo(content, profile, format) {
  if (format == null) return content;
  if (format !== INSTRUCTOR_SIGNUP_MEMO_FORMAT) throw new Error('Unknown instructor completion memo format');
  const lines = instructorProfessionalSummaryLines(profile);
  if (!lines.length) throw new Error('Instructor completion memo summary unavailable');
  return [content, ...lines].join('\n');
}
