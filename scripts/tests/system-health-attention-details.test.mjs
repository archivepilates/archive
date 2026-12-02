import test from 'node:test';
import assert from 'node:assert/strict';
import { classifyNotionDocument, notionAttentionSummary } from '../lib/system-health-queue-policy.mjs';
import { healthFindingSourceRefs, systemHealthEmail } from '../lib/system-health-email.mjs';

const nowMs = Date.parse('2026-11-04T10:00:00Z');
const old = '2026-11-04T08:00:00Z';
const row = (id, data) => ({ doc: { id, data }, ...classifyNotionDocument(data, { nowMs }) });
const identityError = 'Notion 회원 폴더 자동 연결 확인 필요: 회원·강사·제출 원본 신원이 일치하지 않습니다.';

test('counts source identity blocks, provider failures, pending delays and missing times separately', () => {
  const states = [
    row('pending', { notionSync: { status: 'pending', attemptedAt: old } }),
    row('identity', { notionSync: { status: 'failed', failedAt: old, error: identityError } }),
    row('provider', { notionSync: { status: 'failed', failedAt: old, error: 'provider unavailable' } }),
    row('unknown', { notionSync: { status: 'pending' } }),
    row('recent', { notionSync: { status: 'failed', failedAt: '2026-11-04T09:59:00Z' } }),
    row('waiting', { gptStatus: 'waiting_post', notionSync: { status: 'pending', deferredReason: 'awaiting_submission', attemptedAt: old } }),
  ];
  assert.deepEqual(notionAttentionSummary(states), { count: 4, overduePending: 1, overdueFailed: 2,
    unknownTimestamp: 1, identityUnverified: 1, sourceIds: ['pending', 'identity', 'provider', 'unknown'] });
});

test('only the exact server canary envelope separates fixture counts from chart issues', () => {
  const id = 'synthetic-without-a-prefix';
  const fixture = { isTest: true, source: 'notion_projection_live_canary', studioId: 'notion-live-canary',
    recordId: id, requestId: id, bookingId: id, memberId: id, staffId: id, memberPhone: '', staffPhone: '',
    notionSync: { status: 'failed', failedAt: old }, postSubmittedAt: old };
  const prefixOnly = row('plc_media_live_test_unverified', { notionSync: fixture.notionSync });
  const states = [row(id, fixture), prefixOnly, ...[
    { isTest: undefined }, { isTest: 'true' }, { source: 'unknown' }, { studioId: '5330' },
    { memberId: 'unrelated' }, { requestId: 'unrelated' }, { memberPhone: undefined }, { staffPhone: 'not-empty' },
    { studioId: undefined }, { studioId: '5330 ' },
  ].map((patch) => row(id, { ...fixture, ...patch }))];
  assert.ok(states.every(({ needsAttention }) => needsAttention));
  const summary = notionAttentionSummary(states, { privateChart: true });
  assert.equal(summary.count, states.length);
  assert.deepEqual(summary.chartIssueKinds, { verifiedFixture: 1, outOfScopeUnverified: 7, submittedProjection: 1,
    preSubmitIdentityHold: 0, identityHoldWithProjectionEvidence: 0, other: 3 });
  assert.ok(summary.sourceIds.includes(prefixOnly.doc.id));
  assert.equal(notionAttentionSummary(states).chartIssueKinds, undefined);
});

test('chart labels distinguish submission evidence and possible pre-submit holds without changing alerts', () => {
  const id = 'chart';
  const shell = { recordId: id, requestId: id, studioId: '5330', gptStatus: 'waiting_post',
    notionSync: { status: 'failed', failedAt: old, error: identityError } };
  const states = [row(id, shell), row(id, { ...shell, notionSync: { status: 'failed', error: identityError } }),
    ...[
      { preSubmittedAt: old }, { postRecord: { synthetic: 'evidence' } },
      { postSubmittedAt: old, notionSync: { status: 'pending', pendingAt: old } },
      { requestId: 'different' }, { cancelledAt: old }, { notionSync: { ...shell.notionSync, creationTitle: 'uncertain' } },
      { notionSync: { ...shell.notionSync, instructorPageId: 'existing-chart' } }, { sentReportSnapshot: {} },
    ].map((patch) => row(id, { ...shell, ...patch }))];
  const summary = notionAttentionSummary(states, { privateChart: true });
  assert.deepEqual(summary.chartIssueKinds, { verifiedFixture: 0, outOfScopeUnverified: 0, submittedProjection: 3,
    preSubmitIdentityHold: 2, identityHoldWithProjectionEvidence: 1, other: 4 });
  assert.equal(summary.count, states.length);
  assert.equal(summary.unknownTimestamp, 1);
  assert.equal(summary.overduePending, 1);
  assert.equal(summary.overdueFailed, 8);
});

test('explicit empty cancellation is excluded, arbitrary cancelled provider failures stay visible', () => {
  const cancelled = { gptStatus: 'waiting_post', cancelledAt: old,
    notionSync: { status: 'pending', deferredReason: 'cancelled_without_submission', deferredVersion: 'fixture', attemptedAt: old, error: '' } };
  const states = [row('safe', cancelled), row('unknown-write', { ...cancelled,
    notionSync: { status: 'failed', failedAt: old, error: 'provider outcome unknown' } }),
    row('identity-mismatch', { ...cancelled, notionSync: { ...cancelled.notionSync, status: 'failed', error: identityError } }),
    row('no-receipt', { ...cancelled, notionSync: { ...cancelled.notionSync, deferredVersion: '' } }),
    row('known-page', { ...cancelled, notionSync: { ...cancelled.notionSync, instructorPageId: 'bound' } })];
  assert.deepEqual(notionAttentionSummary(states, { privateChart: true }).sourceIds,
    ['unknown-write', 'identity-mismatch', 'no-receipt', 'known-page']);
});

test('safe source references are bounded and deduplicated without leaking arbitrary links or text', () => {
  assert.deepEqual(healthFindingSourceRefs({ sourceRefs: ['privateLessonChartRecords/plc_123',
    'privateLessonChartRecords/plc_123', 'https://untrusted.invalid/token', 'secret/token',
    'privateLessonChartRecords/line\nbreak', 'privateLessonChartRecords/<script>'] }), ['privateLessonChartRecords/plc_123']);
  assert.equal(healthFindingSourceRefs({ sourceRefs: Array.from({ length: 20 }, (_, i) => `privateLessonChartRecords/plc_${i}`) }).length, 5);
});

test('email carries exact references and real observation time without claiming workflow completion', () => {
  const report = systemHealthEmail({ status: 'action_required', findingCount: 1, criticalCount: 0,
    actionRequiredCount: 1, warningCount: 0, repairedCount: 0, restartRequestedCount: 0, mode: 'quick',
    runId: 'fixture', finishedAt: '2026-11-04T10:00:00Z', findings: [{ title: '차트', cause: '원본 검증 보류',
      sourceRefs: ['privateLessonChartRecords/plc_123', 'privateLessonChartRecords/plc_456'] }] }, '/tmp/fixture.json');
  assert.match(report.body, /2026-11-04 19:00:00 KST/);
  for (const id of ['plc_123', 'plc_456']) assert.ok(report.body.includes(`원본 참조: privateLessonChartRecords/${id}`));
  assert.match(report.body, /재실행 요청은 복구 완료가 아닙니다/);
});
