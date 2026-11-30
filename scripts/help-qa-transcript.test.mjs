import test from 'node:test';
import assert from 'node:assert/strict';
import { runSyntheticQA, summarize } from './help-qa-transcript.mjs';

test('preserves synthetic multi-turn transcripts and actual findings separately',()=>{
  const sessions=runSyntheticQA();
  const scenario=sessions.find(s=>s.scenario==='first-visit');
  assert.equal(scenario.turns.length,7);
  assert.equal(scenario.turns[1].question,'2');
  assert.match(scenario.turns[3].answer,/월요일·수요일 저녁/u);
  const summary=summarize(sessions);
  assert.equal(summary.turns,sessions.reduce((sum,s)=>sum+s.turns.length,0));
  assert.equal(summary.passed+summary.findings.length,summary.turns);
  assert.ok(summary.findings.every(f=>f.scenario&&f.turn&&f.reasons.length));
  assert.ok(!JSON.stringify(summary).includes('평일에 근무하고'));
});

test('flags wrong-month and missing choices even if a reply otherwise matches',()=>{
  const sessions=runSyntheticQA((q,state)=>({state,text:q==='12월 수강료 알려주세요'
    ?'12월은 확인이 필요하지만 11월에는 398,000원이에요.'
    :q==='그건 좀 애매한 것 같은데요'?'제가 질문을 정확히 이해하지 못했어요.':'다시 확인해 주세요.',
  choices:[]}));
  const report=summarize(sessions);
  assert.deepEqual(report.findings.find(f=>f.scenario==='unpublished-fee'&&f.turn===1).reasons,
    ['forbidden-answer-present']);
  assert.deepEqual(report.findings.find(f=>f.scenario==='confused-visitor').reasons,
    ['clarification-choices-missing']);
});
