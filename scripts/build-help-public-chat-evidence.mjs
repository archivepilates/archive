import {readFileSync, writeFileSync} from 'node:fs';
import {pathToFileURL} from 'node:url';
import {publicMonths} from '../help/chatbot/content.js';
import {timetables} from '../help/chatbot/timetable.js';

export function timetableTimes(end){
  const table=timetables.find(t=>t.endDate===end);
  if(!table?.byDay)return [];
  return Object.values(table.byDay).map(slots=>slots.map(([time])=>time));
}

export function buildPublicChatEvidence({check=false}={}){
  const out=new URL('../firebase/kangsain-functions/functions/src/memberInquiries/public-chat-evidence.generated.json',import.meta.url);
  const data=publicMonths.map(month=>({
    validFrom:month.start,
    validThrough:month.end,
    rates:month.regular.map(({name,price,duration})=>({name,price,duration})),
    // Comparison metadata is client-only; keep the existing GPT evidence shape.
    promotions:month.promotions.map(({kind,name,price,duration,perPerson,conditions})=>(
      {kind,name,price,duration,perPerson,conditions}
    )),
    promotionNotice:month.promotionNotice,
    times:timetableTimes(month.end)
  }));
  const expected=JSON.stringify(data,null,2)+'\n';
  if(check){
    if(readFileSync(out,'utf8')!==expected)throw Error('Help GPT evidence is stale; run node scripts/build-help-public-chat-evidence.mjs');
  }else writeFileSync(out,expected);
}

if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)buildPublicChatEvidence({check:process.argv.includes('--check')});
