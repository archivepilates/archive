import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { createHash } from 'node:crypto';
const require = createRequire(new URL('../../firebase/kangsain-functions/functions/package.json', import.meta.url));
const ts = require('typescript');
const root = new URL('../../', import.meta.url);
const base = '49f617ec76973b25cb2cf3e33bee156ea79cd527';
const preTransition = '9ab522c2168f0a1e7378b3d26db7b953e436a0ae';
const pairedBooking = '665b1bfbd2a9ec8db9b56a12de39f844bc7332ec';
const boundedRecovery = 'd018232e8a930e6d47efd8d1e14b7e13b2131978';
const reservationApproval = 'bff89d53acadaace4eb9a91e4c070cb936c04da3';
const prefix = 'firebase/kangsain-functions/functions/src/alimtalk/';
const read = file => readFileSync(new URL(file, root), 'utf8');
const atRevision = (revision, file) => execFileSync('git', ['show', `${revision}:${file}`], { cwd: root, encoding: 'utf8' });
const before = file => atRevision(base, file);
const ast = (text, file) => ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true);
const functions = source => new Map(source.statements.filter(ts.isFunctionDeclaration)
  .map(statement => [statement.name.text, statement.body.getText(source)]));
const digest = text => createHash('sha256').update(text).digest('hex');
function replaceOnce(source, from, to) {
  assert.equal(source.split(from).length - 1, 1, `Expected exact reviewed change: ${from.split('\n')[0]}`);
  return source.replace(from, to);
}
function pinBodies(expected, revision, file, names) {
  const reviewed = functions(ast(atRevision(revision, file), file));
  for (const name of names) {
    assert.ok(reviewed.has(name), `${revision}: ${name}`);
    expected[name] = digest(reviewed.get(name));
  }
}

// Keep the old dispatch audit independently reproducible. Validate the entire declaration
// (including default arguments) at each reviewed transition, never the working tree as a baseline.
function reviewedQueue(expected, file) {
  const declarations = text => {
    const source = ast(text, file);
    const nodes = source.statements.filter(ts.isFunctionDeclaration);
    const table = new Map(nodes.map(node => [node.name.text, node.getText(source)]));
    assert.equal(table.size, nodes.length);
    return table;
  };
  const original = atRevision('f5d22796c2fc8a7e25e0d0814b78f32c9b8cf0d1', file);
  assert.deepEqual(Object.fromEntries([...functions(ast(original, file))].map(([k,v]) => [k,digest(v)])), expected);
  let previous = declarations(original);
  for (const [revision, allowed] of [
    // #93: recover only the exact, verified pre-transport identity failure.
    ['693c2a1ed9b2f40add2fb88efc3af0ef7cc45f2e', ['processAlimtalkCandidateOutcome', 'processClaimedCandidateOutcome',
      'matchesReportApproval', 'freshHistoryCheck', 'sameUnsentFailure', 'recoverUnsentPrivateReport',
      'finalPrivateLessonReportSendabilityIssue']],
    // #95: isolate stale receipts, default maintenance to preview, protect legacy identities.
    ['0b6a657758e18f9a563587252ed54b49deed3825', ['closeStaleLongAbsenceCandidate', 'processClaimedCandidateOutcome',
      'settleBlockedLongAbsence', 'isLongAbsenceExclusion', 'claimCandidate', 'assertLongAbsenceNativeTransport']],
    ['46931e4a17616b89584e75a4b5d427e902808302', ['closeStaleLongAbsenceCandidate']],
    ['214bf40188c850e6f94973594c97f03dda4c6cd7', ['closeStaleLongAbsenceCandidate', 'processClaimedCandidateOutcome',
      'settleBlockedLongAbsence', 'assertLongAbsenceNativeTransport']],
    // Proposed native ticket-notice guard: retain every existing declaration and pin
    // exactly the five changed declarations. Production review/activation is separate.
    ['02a8f277aa7a184787d95832f74574c97169b7b6', ['processAlimtalkQueue', 'processClaimedCandidateOutcome',
      'reviewBlockedTicketExpiry', 'claimCandidate', 'sendSolapiMessage']],
    ['45c19c3d039bc8feb7653bed003ab9e8021df59f', ['claimCandidate']],
    // Archive Sign: preserve one transport, never use the overnight booking exception for a signature.
    ['225e775487381f49754315ea292de3daf32ca9a2', ['processAlimtalkQueue', 'processClaimedCandidateOutcome',
      'claimCandidate', 'sendSolapiAlimtalk', 'sendSolapiMessage']],
  ]) {
    const reviewed = declarations(atRevision(revision, file));
    assert.deepEqual([...reviewed.keys()].filter(k => previous.get(k) !== reviewed.get(k)), allowed);
    assert.ok([...previous.keys()].every(k => reviewed.has(k)));
    pinBodies(expected, revision, file, allowed);
    previous = reviewed;
  }
  assert.match(previous.get('closeStaleLongAbsenceCandidate'), /preview = true/);
  assert.match(previous.get('claimCandidate'), /signup.kind !== "combined" && !\(current as any\).combinedClaim/);
  assert.match(previous.get('sendSolapiMessage'), /if \(combined\) \{[^}]+assertMemberDispatchAllowed\(\);/);
  assert.deepEqual(declarations(read(file)), previous);
}

// Pin exact changed declarations for the ticket transition and merged expiry guard. All other
// declarations still have to match the previously reviewed source in order.
const ticketTransition = {
  'dedupe.ts': {
    'import ./ticketExpiryIdentity': '02aa92a85b98ca3bbaa4dc4498dace42a45f7bafffa56d9a453d0b8e98fbbef2',
    'import ./ticketNoticePolicy': 'fb828dafe5f168cccd6b13da8c8b290cb339c8bff1c9975292297dd0667c1600',
    MEMBER_CARE_TYPE_BY_TEMPLATE: '99f1c6c04e437be603282ce808723e81b38ab616cd4e91d4f5633f50106870c4',
    findCompletedDuplicateForCandidate: '4a986be62d575488e1d1823c860d4c1b7e2fff3b24f85abba5d873a67ca652b5',
    findRecentMemberCareDuplicate: 'ab64f72e3f53a0f2f1e1f2256cdcb338ef757673e5fd2aee432c16951588419d',
    ticketExpiryPhoneVariants: '2b4a21aab1a17c382654c9334d28c56cf3b261a92147f9406fb7048f584f35be',
    currentTicketEvidence: 'bc39e1c0acf128e0f4039cfcdf9ba7daf21f10162a4eb34548e2d1722bb37415',
    sameTicketFactIssuance: '0d56df668a59dcfc43cca9c700bde8a5835178841c8002ca44ff1c2004798956',
    isTicketReminder: null,
  },
  'templates.ts': {
    ALIMTALK_MEMBER_EXCLUSION_REASONS: '0027dcd22c6e8f89358f671b42a86e1e8dd5691b69f7c87cab5962b5871ae957',
    'import ./ticketNoticePolicy': '0851b962f20b70a30915d0b01c250a5b91deb6e0d30ff559b2399863e8f6766d',
    ALIMTALK_TEMPLATE_CHANNEL_IDS: '5390469b033010afddbc25835f46c0eca4d45ed06f7a325be4889fe4a819dfc4',
    STATIC_APPROVED_ALIMTALK_TEMPLATE_CODES: '591a5fdc6ece023c7a41d1bb08487d3137abe06c12e199095f705e95458250dd',
    ALIMTALK_DEDUPE_POLICIES_BY_TEMPLATE_CODE: 'c9a28e521f9507f25b76ca9070887b1f68017b30e90b5ad7e57f9322c75bd2bd',
  },
  'renewalSendGuard.ts': {
    'import ./ticketNoticePolicy': '9d03b50ee369556b3776b1ff62a25052bde1aa5d68845c32c57061d9e356f723',
    renewalCandidateProfileIssue: 'e29c2a86e3f58d58570461b724e2470bad1f7b1a46806f02c306b4556447115c',
  },
};
function statementHashes(source, file) {
  const parsed = ast(source, file);
  const entries = parsed.statements.map(node => [ts.isImportDeclaration(node) ? `import ${node.moduleSpecifier.text}`
    : ts.isVariableStatement(node) ? node.declarationList.declarations.map(item => item.name.getText(parsed)).join(',')
      : node.name.getText(parsed), digest(node.getText(parsed))]);
  const result = new Map(entries);
  assert.equal(result.size, entries.length, file);
  return result;
}
function previousTicketPolicy(name) {
  const file = prefix + name;
  const expected = atRevision(preTransition, file);
  const prior = statementHashes(expected, file);
  let actual = read(file);
  if (name === 'renewalSendGuard.ts') {
    // #111 added the paid successor exclusion only for count reminders. Still check its
    // parent against every existing ticket transition hash and original exception below.
    const paidSuccessor = 'eb993392bb34c3f8483aea822daddf29259d4c96';
    assert.equal(actual, atRevision(paidSuccessor, file));
    actual = atRevision(paidSuccessor + '^', file);
  }
  const current = statementHashes(actual, file);
  const changes = ticketTransition[name];
  const unmodified = table => [...table].filter(([key]) => !Object.hasOwn(changes, key));
  assert.deepEqual(unmodified(current), unmodified(prior));
  for (const [key, hash] of Object.entries(changes)) assert.equal(current.get(key) ?? null, hash, key);
  return expected;
}
const welcomePreflightBranches = [
  `      if (err instanceof MembershipWelcomePreflightError) {
        const recorded = await deferMembershipWelcomePreflight({ db, timestamp: nowTimestamp }, claimed, err);
        if (recorded) deferred += 1;
        else {
          failed += 1;
          logger.error("Membership welcome preflight state conflict; no attempt recorded", { candidateId: claimed.candidateId });
        }
        continue;
      }
`,
  `    if (err instanceof MembershipWelcomePreflightError) {
      const recorded = await deferMembershipWelcomePreflight({ db, timestamp: nowTimestamp }, claimed, err);
      if (!recorded) logger.error("Membership welcome preflight state conflict; no attempt recorded", { candidateId: claimed.candidateId });
      return { processed: true, status: recorded ? "deferred" : "failed", lastError: recorded ? err.message : "membership_welcome_preflight_state_conflict" };
    }
`,
];

for (const name of ['processAlimtalkQueue.ts', 'instructorLessonSampleApproval.ts']) {
  test(`${name}: execution bodies preserve the reviewed quiet-hours release`, () => {
    const file = prefix + name;
    const audit = JSON.parse(read('scripts/fixtures/member-dispatch-execution-audit.json'));
    assert.equal(audit.approval, 'user_member_dispatch_quiet_hours_20261022');
    assert.equal(audit.policy, 'member_dispatch_kst_0900_2300_v1');
    const current = functions(ast(read(file), file));
    const expected = { ...audit.functions[name] };
    if (name === 'processAlimtalkQueue.ts') {
      // Reviewed releases 8088b868 (allocation preflight) and b4cc07b6 (one test exception).
      // Pin only their changed bodies; keep every other original execution hash intact.
      pinBodies(expected, 'b4cc07b6039022fb363facaae1e66e77c1fe204d', file,
        ['processAlimtalkQueue', 'processAlimtalkCandidateOutcome', 'claimCandidate', 'sendSolapiAlimtalk', 'skipBlockedInstructorAllocation']);
      // Only these bodies change for the 2026-12-09 expiry transport guard.
      Object.assign(expected, {
        processAlimtalkQueue: 'e047e9da57ee87524f6ee83253f5c6e7ba632a616138f7fd486be9329258df49',
        processAlimtalkCandidateOutcome: 'f083cbefb105f7494e0e564eb24a5bee0f6a1c9a54d84f8d87bd8856c9cf73a5',
        reviewBlockedTicketExpiry: '88dc5fd88daad3d941684bee03b72eff43f1071998139aa03b6302dabe6cd4f1',
        claimCandidate: '2f249c347b4a07adaac68eef1053e50e6925d8657838734d27a818af841c6f85',
        sendSolapiMessage: '63b96bcea6168279ab15487774cc1011c289df81e66f3f89c66897a9e74623fc',
      });
      expected.templateVariables = 'b7957ad3a41ed5f0c6094dcb5c4aa3d98378c4d9a7376115e82ebceb25cc1e0c';
      // Long absence alone moves to the native Mac readback. Keep every other
      // execution body pinned, including the expiry and quiet-hours handling.
      Object.assign(expected, {
        assertLongAbsenceNativeTransport: '151611eebbfc2a6977dc4dd696ed7605a43e8cd8da63e9737808f011e1460ea6',
        claimCandidate: '133035736a32e5ea382acb00e9d6127d218beef593b30f75f52d573f309c9b6c',
        needsNativeHolding: 'c2ad57ab8ca42f966c6acca9ac8834b05ecda27ec5ab5a9bbb7bae3e2e8fa913',
        isLongAbsenceExclusion: '1f4f327d121b0e1bf51cebbc5debc6b96f90c5679e3e1d85f381ff5bed492c77',
        processAlimtalkCandidateOutcome: 'be36fb4d4f6c5d0ece2ba21a561a36b3a784281461b80e3de5b98bfb30a9903a',
        processAlimtalkQueue: 'd262665db192e20d3f08620cfff81d45263e6ff3a0996c9945742f8ae8692526',
        processLongAbsenceWithNativeHolding: 'a76b3255761510db11b8c2c88d02a8156f5bb612d933ca8ab499a074c09df789',
        sameLongAbsenceLease: 'af735c2484c95eafb95cd0ac80aed4a397bec78d8bc7c1595028982a4836f245',
        sendSolapiAlimtalk: '7102fa4446822a214a455a651ec2a9824f7ff11a1cb65ff827cb2959a3c99a67',
        sendSolapiMessage: '3b183cb16c806c21573cc066a843cb5d9a159a5c751dd17688113add25dab392',
        settleBlockedLongAbsence: '4a7a30bf98d0cbf74e3705a7b5935dbf0ec6730a5bc19ccf8ced5587be3986de',
        validLongAbsenceNativeTarget: '58f0ee842840c013e5040c8de06f85788a7774a8cb6326fe2dae3163a27fe4e9',
      });
      // Reviewed instructor first-confirmation dispatch boundary. Pin only the four changed functions.
      pinBodies(expected, 'efe47eb96f4e1ad0ba1f4c5d3338ecdedae2b712', file,
        ['processAlimtalkQueue', 'claimCandidate', 'sendSolapiAlimtalk', 'sendSolapiMessage']);
      // Private report trigger, exact lease/revision checks and pre-POST marker. Keep every other hash pinned.
      Object.assign(expected, {
        processAlimtalkQueue: 'fdf10cc762c064a13e714b85929a4e7a583b649b01d39ac19420405eeb0d54a2',
        processAlimtalkCandidateOutcome: '70a38696e3be18751eb299285d916a2c7d8ddb33434ea800ac0d9db8aef70ddd',
        claimCandidate: 'ea62796a1b1ca639405dd3b29c2283cd7237ef09c15b38640634839a31436275',
        deferMemberDispatchCandidate: 'a694ebe101f5f0f00d9017f964ee65c63c68edd541159216ca0c249d7ad1b070',
        finalPrivateLessonReportSendabilityIssue: '9c97a5749ba6771c48698d357ff124ff17ae4d9135bb6e63b355a3c40b4d5d2a',
        inbodyLinkIdForCandidate: '3febb82e7ddd51415b6fb498b4aedf84b0c52b9ae06c2fc0f7183f578e450f4d',
        lockPrivateLessonReportForSend: '968278e014799180c17d82b813d5df59aaee3d0ccf1f088e2f2c3eda74f4676d',
        markPrivateLessonReportFailed: 'ef7ddcdb865f33f5baba643a1291b75d60372822b4403848cd218dac3273f86d',
        matchesReportApproval: 'edfc044f212f14bbe113edebd9676fb1b250638378a5177a55028441ecef9bdc',
        processJustApprovedPrivateReport: '2a30e9b8a27edd05b0dbdaeae882ae757351bb167508e5ce8086e2cf5363bb16',
        reportLinkIdForCandidate: '66427e391f18470f4dfb4fd5ba34888909ac300bb87e41578ea8e206493160f6',
        sameReportLease: 'fb162ef8bc48fe3f61aa7a775c3fc236e0b1d6fdb1ca7bc91923518a6bb5bb3a',
        sendSolapiMessage: '203d1182d4e22250d533763a2b410588d5b1c8fd34da65a3e0828817fe19db64',
      });
      reviewedQueue(expected, file);
    }
    if (name === 'instructorLessonSampleApproval.ts') {
      // Normalize only the approved D-1 timing copy; retain all execution-body hashes.
      for (const [key, count] of [
        ['instructorLessonApprovalCutoffIssue', 1], ['approveInstructorLessonAlimtalkBatchHandler', 2],
        ['sendApprovedInstructorLessonAlimtalks', 2], ['sendSampleApprovalEmail', 2], ['approvalConfirmationHtml', 1],
      ]) {
        const body = current.get(key);
        assert.equal(body.split('14:00').length - 1, count, key);
        current.set(key, body.replaceAll('14:00', '18:00'));
      }
      const sourceCheck = current.get('instructorLessonCandidateSourceIssue');
      const teamCall = 'instructorLessonManagementNumberFor({ title: lecture.title, lessonDate, teamLesson: isTeamInstructorLessonBooking(booking) })';
      assert.equal(sourceCheck.split(teamCall).length - 1, 1);
      current.set('instructorLessonCandidateSourceIssue', sourceCheck.replace(teamCall,
        'instructorLessonManagementNumberFor({ title: lecture.title, lessonDate })'));
      pinBodies(expected, '15ccdd571d27dc96434a5334aba3ed7bd887ab34', file, ['canRecoverBlockedInstructorLessonSample']);
      pinBodies(expected, pairedBooking, file, ['prepareInstructorLessonSampleApprovals', 'sendApprovedInstructorLessonCandidate',
        'instructorLessonGroupSourceIssue', 'pairedBookingMaterialIssue']);
      pinBodies(expected, boundedRecovery, file, ['prepareInstructorLessonSampleApproval', 'remindPendingInstructorLessonApprovals',
        'manualInstructorD1TimeIssue', 'manualApprovalState', 'mayRecoverUnsentManualSample', 'manualInstructorD1ApprovalProof',
        'prepareManualInstructorD1Sample', 'getManualInstructorD1Approval', 'dispatchManualInstructorD1']);
      for (const key of ['approveInstructorLessonAlimtalkBatchHandler', 'sendApprovedInstructorLessonAlimtalks']) {
        const reviewed = functions(ast(atRevision(boundedRecovery, file), file)).get(key);
        expected[key] = digest(reviewed.replaceAll('14:00', '18:00'));
      }
    }
    assert.deepEqual(Object.fromEntries([...current].map(([key, body]) => [key, createHash('sha256').update(body).digest('hex')])), expected);
    for (const branch of name === 'processAlimtalkQueue.ts' ? welcomePreflightBranches : [])
      assert.equal(read(file).split(branch).length - 1, 1, 'Existing typed welcome preflight branch remains intact');
    const imports = ast(read(file), file).statements.filter(ts.isImportDeclaration);
    const shared = imports.find(node => node.moduleSpecifier.text === './targetValidationChecks');
    assert.ok(shared);
    const names = new Map(shared.importClause.namedBindings.elements.map(node => [node.name.text, node.propertyName?.text || node.name.text]));
    assert.equal(names.get('autoSendabilityIssue'), 'targetEligibilityIssue');
    assert.equal(names.get('findCompletedDuplicateForCandidate'), 'targetDuplicateIssue');
  });
}
test('eligibility preserves previous rules outside the exact reviewed source and template guards', () => {
  const file = prefix + 'eligibility.ts';
  const old = functions(ast(before(file), file)).get('autoSendabilityIssue');
  const currentBodies = functions(ast(read(file), file));
  const reviewedReservation = functions(ast(atRevision(reservationApproval, file), file));
  assert.equal(currentBodies.get('inspectReservationOpenSendabilityIssue'), reviewedReservation.get('inspectReservationOpenSendabilityIssue'));
  let current = currentBodies.get('evaluateAutoSendability');
  current = replaceOnce(current, '  // A test override does not turn an outdoor booking into a regular group lesson.\n  const outdoorIssue = await currentOutdoorGroupSurveyExclusionReason(candidate);\n  if (outdoorIssue) return outdoorIssue;\n', '');
  current = replaceOnce(current, 'options.verifiedReservationTemplate\n      ? { approved: true, retryable: false, state: options.verifiedReservationTemplate }\n      : await alimtalkTemplateReadiness(candidate.templateCode, options)', 'await alimtalkTemplateReadiness(candidate.templateCode)');
  current = replaceOnce(current, 'ticketFactPayloadIssue(candidate) || requiredPayloadIssue(candidate)', 'requiredPayloadIssue(candidate)');
  assert.equal(current, old);
  const checks = read(prefix + 'targetValidationChecks.ts');
  assert.match(checks, /options\.readOnly \? inspectAutoSendabilityIssue\(candidate, today\) : autoSendabilityIssue\(candidate, today\)/);
  assert.match(checks, /return findCompletedDuplicateForCandidate\(candidate, key, windowDays\)/);
});
for (const name of ['dedupe.ts', 'templates.ts', 'templateTargetRules.ts', 'recipientExclusion.ts', 'testRecipients.ts',
  'privateSurveySendGuard.ts', 'renewalSendGuard.ts', 'longAbsenceSendGuard.ts', 'approvalStore.ts']) {
  test(`${name}: existing policy is preserved outside exact reviewed changes`, () => {
    if (name === 'templates.ts') {
      const file = prefix + name;
      const metadata = new Set(['RESERVATION_OPEN_ALIMTALK_TEMPLATE', 'PRIVATE_SURVEY_NONWELCOME_CONTRACT',
        'PRIVATE_LESSON_REPORT_NONWELCOME_CONTRACT']);
      const seen = new Set();
      const current = ast(previousTicketPolicy(name), file);
      const policyStatements = current.statements.filter(statement => {
        if (!ts.isVariableStatement(statement)) return true;
        const declarations = statement.declarationList.declarations;
        const names = declarations.map(node => node.name.getText(current));
        if (!names.some(name => metadata.has(name))) return true;
        assert.equal(declarations.length, 1);
        assert.equal(names.length, 1);
        assert.equal(seen.has(names[0]), false);
        seen.add(names[0]);
        return false;
      });
      assert.deepEqual(seen, metadata, 'Only the three independently audited metadata declarations are additional');
      const baseline = ast(before(file), file);
      assert.deepEqual(policyStatements.map(node => node.getText(current)), baseline.statements.map(node => node.getText(baseline)));
      return;
    }
    let current = Object.hasOwn(ticketTransition, name) ? previousTicketPolicy(name) : read(prefix + name);
    if (name === 'approvalStore.ts') {
      current = replaceOnce(current, 'import { hasDailyAdmission } from "./dailyAdmission";\n', '');
      current = replaceOnce(current, '  // Only exact journaled automatic targets survive an unrelated later root.',
        '  // A root created later still takes precedence over that earlier small batch.');
      current = replaceOnce(current, `    if (scope === "daily" && candidate.approvalGateMode === "below_threshold" && candidate.queuedBy === "auto") {\n      if (rootId !== alimtalkApprovalId(candidate.studioId, today)) return "approval_binding_invalid";\n      return await hasDailyAdmission(tx, rootId, candidate, batches) ? "" : "approval_snapshot_not_approved";\n    }\n`, '');
    }
    if (name === 'templateTargetRules.ts') {
      current = current.replace('      "예약에 연결된 수강권이 야외수업이 아님",\n', '')
        .replace('      "야외수업 예약 (출석 이력에서도 제외)",\n', '');
      const exception = '      "스타터 프라이빗·OT 2회권 횟수부족 안내 제외",\n';
      assert.equal(current.split(exception).length - 1, 2);
      current = current.replaceAll(exception, '');
    }
    if (name === 'renewalSendGuard.ts') {
      const exception = '  if ((candidate.type === "private_count_low" || candidate.type === "remaining_low")\n'
        + '    && isStarterPrivateIntroTicket(target)) return "스타터 프라이빗·OT 2회권 횟수부족 안내 제외";\n';
      assert.equal(current.split(exception).length - 1, 1);
      current = current.replace('  isStarterPrivateIntroTicket,\n', '').replace(exception, '');
    }
    if (name === 'recipientExclusion.ts') {
      const file = prefix + name;
      // Verify the entire new source before checking its reviewed predecessor against older policy.
      assert.equal(digest(current), 'a507b9ee6d39c24d31270b88b5cfe472d971ba1f36120b65e515ba20f7e5877c');
      current = atRevision('2142e413d61a5b419fad93bfd6de46a2a0e4a6b6', file);
      const key = 'currentAutomaticMemberExclusionReason';
      current = replaceOnce(current, functions(ast(atRevision(reservationApproval, file), file)).get(key),
        functions(ast(atRevision(`${reservationApproval}^`, file), file)).get(key));
      const parsed = ast(current, prefix + name);
      const added = parsed.statements.find(node => ts.isFunctionDeclaration(node)
        && node.name.text === 'currentOutdoorGroupSurveyExclusionReason');
      assert.ok(added);
      current = current.slice(0, added.getStart(parsed)) + current.slice(added.end + 2);
      current = current.replace('import { isOutdoorGroupSurveyBooking, OUTDOOR_GROUP_SURVEY_EXCLUSION_REASON } from "../privateSurvey/groupSurveyBookingPolicy";\n', '')
        .replace('    if (isOutdoorGroupSurveyBooking(booking)) return OUTDOOR_GROUP_SURVEY_EXCLUSION_REASON;\n', '');
    }
    assert.equal(current, before(prefix + name));
  });
}
