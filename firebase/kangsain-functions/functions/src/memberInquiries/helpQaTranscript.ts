import type {Request} from "firebase-functions/v2/https";
import {Timestamp} from "firebase-admin/firestore";
import {db} from "../config/firebase";
import {safeHelpQaText} from "./publicNaturalChat";

export const HELP_QA_CONSENT = "help-quality-2026-11-v1";
export const HELP_QA_CONTROL = "helpQaPilotControl";
export const HELP_QA_RECORDS = "helpQaPilotSessions";
const day=86400000;
const origins=new Set(["https://help.archivepilates.com","https://archive-pilates-help.web.app"]);
const id=/^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
const topics=["general","schedule","pricing","holding","booking","plan","trial","refund","identity","renewal","facility","other"];
const modes=["ai","official","basic","ai-fallback"];
const maxTurns=40;
const storedFor=20*day; // Leave space for asynchronous TTL and the existing 7-day recovery backups.
type Schedule={period:string;day:string;slots:{time:string;staff:string}[]};
type Turn={question:string;answer:string;mode:string;topic:string;clarify:boolean;schedule?:Schedule};
type Command={action:"start"|"withdraw";session:string}|{action:"record";session:string;step:number;turn:Turn};
type Settings={active:boolean;startedAt:number;endsAt:number};
type Result = "started"|"recorded"|"duplicate"|"closed"|"limited"|"withdrawn";
function parseSchedule(value:unknown):Schedule|null{
  if(!value||typeof value!=="object"||Array.isArray(value)||Object.keys(value).sort().join(",")!=="day,period,slots")return null;
  const v=value as Record<string,unknown>;
  if(typeof v.period!=="string"||!/^20\d{2}[.]\d{2}[.]\d{2}~(?:20\d{2}[.])?\d{2}[.]\d{2}$/.test(v.period)||
    typeof v.day!=="string"||!/^[월화수목금토일]$/.test(v.day)||!Array.isArray(v.slots)||v.slots.length>24||
    !v.slots.every(s=>s&&typeof s==="object"&&!Array.isArray(s)&&Object.keys(s).sort().join(",")==="staff,time"&&
      typeof s.time==="string"&&/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(s.time)&&typeof s.staff==="string"&&/^E?M?Y?$/.test(s.staff)))return null;
  return {period:v.period,day:v.day,slots:v.slots};
}
export function parseHelpQaCommand(value:unknown):Command|null{
  if(!value||typeof value!=="object"||Array.isArray(value))return null;
  const v=value as Record<string,unknown>;
  const keys=Object.keys(v).sort().join(",");
  if(typeof v.session!=="string"||!id.test(v.session)||v.consent!==HELP_QA_CONSENT)return null;
  if((v.action==="start"||v.action==="withdraw")&&keys==="action,consent,session")return {action:v.action,session:v.session};
  if(v.action!=="record"||!["action,answer,clarify,consent,mode,question,session,step,topic","action,answer,clarify,consent,mode,question,schedule,session,step,topic"].includes(keys)
    ||typeof v.step!=="number"||!Number.isSafeInteger(v.step)||v.step<1||v.step>maxTurns
    ||typeof v.mode!=="string"||!modes.includes(v.mode)||typeof v.topic!=="string"||!topics.includes(v.topic)
    ||typeof v.clarify!=="boolean"||!safeHelpQaText(v.question,160,true)||!safeHelpQaText(v.answer,1800,false))return null;
  const schedule=parseSchedule(v.schedule);
  if(v.schedule!=null&&!schedule)return null;
  return {action:"record",session:v.session,step:v.step,turn:{question:v.question,answer:v.answer,mode:v.mode,topic:v.topic,clarify:v.clarify,...(schedule?{schedule}:{})}};
}
function settings(value:FirebaseFirestore.DocumentData|undefined,now:number):Settings{
  const startedAt=value?.startedAt instanceof Timestamp?value.startedAt.toMillis():0;
  const endsAt=value?.endsAt instanceof Timestamp?value.endsAt.toMillis():0;
  return {active:value?.enabled===true&&value?.consent===HELP_QA_CONSENT&&startedAt>0&&startedAt<=now&&
    endsAt>now&&endsAt>startedAt&&endsAt-now<=21*day,startedAt,endsAt};
}
export function helpQaStore(firestore:FirebaseFirestore.Firestore){
  const control=firestore.collection(HELP_QA_CONTROL).doc("active");
  return {
    async status(now:number){return settings((await control.get()).data(),now);},
    async apply(cmd:Command,now:number):Promise<Result>{
      const document=firestore.collection(HELP_QA_RECORDS).doc(cmd.session);
      return firestore.runTransaction(async tx=>{
        const current=await tx.get(document);
        if(cmd.action==="withdraw"){
          // Tombstone contains no dialogue and prevents a reordered in-flight POST from restoring it.
          if(current.exists&&!current.get("withdrawn")){
            tx.set(document,{withdrawn:true,expireAt:Timestamp.fromMillis(now+day)});
          }
          return "withdrawn";
        }
        const config=settings((await tx.get(control)).data(),now);
        if(!config.active||current.get("withdrawn"))return "closed";
        const ledger=firestore.collection(HELP_QA_CONTROL).doc("daily_"+Math.floor(now/day));
        const tally=await tx.get(ledger);
        const submitted=current.get("turns")??{};
        const createdAt=current.get("createdAt");
        if(cmd.action==="record"&&(!current.exists||!(createdAt instanceof Timestamp)||createdAt.toMillis()<config.startedAt||
          createdAt.toMillis()+storedFor<=now))return "closed";
        if(cmd.action==="start"&&current.exists)return "closed";
        if(cmd.action==="record"&&Object.hasOwn(submitted,String(cmd.step)))return "duplicate";
        // The public write budget is bounded across devices; no IP, account ID or cookie is recorded.
        const count=tally.get("count")??0;
        if(!Number.isSafeInteger(count)||count<0||count>=600)return "limited";
        tx.set(ledger,{count:count+1,expireAt:Timestamp.fromMillis(now+2*day)});
        if(cmd.action==="start"){
          tx.create(document,{consent:HELP_QA_CONSENT,createdAt:Timestamp.fromMillis(now),expireAt:Timestamp.fromMillis(now+storedFor),turns:{}});
          return "started";
        }
        if(cmd.action!=="record")return "closed";
        tx.set(document,{consent:HELP_QA_CONSENT,
          createdAt:createdAt??Timestamp.fromMillis(now),
          expireAt:Timestamp.fromMillis((createdAt?.toMillis()??now)+storedFor),
          turns:{...submitted,[cmd.step]:cmd.turn}});
        return "recorded";
      });
    }
  };
}
type Store=ReturnType<typeof helpQaStore>;
export function createHelpQaTranscriptHandler(store:Store=helpQaStore(db),clock=Date.now){
  return async (req:Request,res:any):Promise<void>=>{
    res.set("Cache-Control","private, no-store");
    res.set("X-Content-Type-Options","nosniff");
    const now=clock();
    try{
      if(req.method==="GET"){
        const s=await store.status(now);
        res.status(200).json({enabled:s.active, ...(s.active?{consent:HELP_QA_CONSENT,endsAt:s.endsAt}:{})});return;
      }
      if(req.method!=="POST"){res.status(405).json({ok:false});return;}
      if(!origins.has(req.get("origin")??"")||req.get("sec-fetch-site")!=="same-origin"){
        res.status(403).json({ok:false});return;
      }
      if(!req.is("application/json")||!req.rawBody||req.rawBody.length>7500){
        res.status(400).json({ok:false});return;
      }
      const cmd=parseHelpQaCommand(req.body);
      if(!cmd){res.status(400).json({ok:false});return;}
      const result=await store.apply(cmd,now);
      res.status(result==="closed"?409:result==="limited"?429:200).json({ok:["started","recorded","duplicate","withdrawn"].includes(result)});
    }catch{res.status(503).json({ok:false});}
  };
}
