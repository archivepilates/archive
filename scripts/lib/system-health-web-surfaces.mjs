import { missingCoreMenu } from '../validate-core-menu.mjs';

export const HEALTH_WEB_SURFACES = [
  ...[
    ['', '홈'],
    ['staff/', '강사'],
    ['private/', '프라이빗'],
    ['sequence/', '시퀀스 노트'],
    ['instructor-lessons/', '강사레슨'],
    ['member-registration/', '회원등록'],
    ['messages/', '알림톡'],
    ['recommended-meals/', '추천식단'],
    ['video-analytics/', '영상 시청'],
    ['refunds/', '환불'],
    ['business/', '경영'],
    ['automation/', '자동화 관제'],
    ['rules/', '운영규칙'],
    ['imports/', '원본'],
    ['settings/', '설정'],
  ].map(([route, name]) => ({ area: 'core', title: `ARCHIVE CORE ${name}`, url: `https://core.archivepilates.com/${route}`, file: `core/${route}index.html` })),
  { area: 'private', title: '회원 프라이빗 사전설문', url: 'https://in.archivepilates.com/privateSurvey/', marker: '<title>ARCHIVE PILATES 프라이빗 사전설문</title>' },
  { area: 'private', title: '강사 프라이빗 기록', url: 'https://in.archivepilates.com/private-chart/', marker: '<title>ARCHIVE PILATES Private Chart</title>' },
  { area: 'welcome', title: '기존 회원가입 계약 열람', url: 'https://in.archivepilates.com/memberSignup/', marker: '<title>ARCHIVE PILATES 회원가입서</title>' },
];

export async function probeWebSurface(target, { fetchImpl = fetch, timeoutMs = 15000 } = {}) {
  const started = Date.now();
  try {
    const response = await fetchImpl(target.url, { redirect: 'manual', signal: AbortSignal.timeout(timeoutMs) });
    const text = await response.text();
    const statusOk = response.status >= 200 && response.status < 300;
    const missing = target.area === 'core' ? missingCoreMenu(target.file, text) : null;
    const markerOk = missing ? missing.length === 0 : text.includes(target.marker);
    return { ...target, ok: statusOk && markerOk, status: response.status, markerOk,
      ms: Date.now() - started, verification: 'public_shell_only',
      ...(!statusOk ? { error: `HTTP ${response.status}` } : !markerOk ? {
        error: missing ? `CORE 화면 구성 누락: ${missing.join(', ')}` : '예상 페이지 식별 문구 누락',
      } : {}) };
  } catch (error) {
    return { ...target, ok: false, status: 0, ms: Date.now() - started, verification: 'public_shell_only', error: error instanceof Error ? error.message : String(error) };
  }
}
