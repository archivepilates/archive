import {createHmac} from "node:crypto";
import {isIP} from "node:net";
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
type Settings={active:boolean;startedAt:number;endsAt:number;limiterKey:string};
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
export function helpQaSource(network:unknown):string|null{
  if(typeof network!=="string")return null;
  const ip=network.trim().toLowerCase();
  const version=isIP(ip);
  if(version===4)return ip;
  if(version!==6||ip.includes("%"))return null;
  if(/^::ffff:[0-9]+[.]/.test(ip))return ip.slice(7);
  // Normalize IPv6 before limiting by /64 so privacy-address rotation cannot mint new buckets.
  const canonical=new URL("http://["+ip+"]").hostname.slice(1,-1);
  const mapped=canonical.match(/^::ffff:([a-f0-9]{1,4}):([a-f0-9]{1,4})$/);
  if(mapped){
    const hi=parseInt(mapped[1],16),lo=parseInt(mapped[2],16);
    return [hi>>8,hi&255,lo>>8,lo&255].join(".");
  }
  const [lead,tail]=canonical.split("::");
  const a=lead?lead.split(":"):[],b=tail?tail.split(":"):[];
  return (tail===undefined?a:[...a,...Array(8-a.length-b.length).fill("0"),...b]).slice(0,4).join(":")+"::/64";
}
// Cloud Functions supplies the client-facing address first, followed by proxy hops.
// Treat it as an availability heuristic, not authentication, proof of consent, or membership.
export function helpQaClientSource(hops:readonly string[]|undefined):string|null{
  return helpQaSource(hops?.[0]);
}
function settings(value:FirebaseFirestore.DocumentData|undefined,now:number):Settings{
  const startedAt=value?.startedAt instanceof Timestamp?value.startedAt.toMillis():0;
  const endsAt=value?.endsAt instanceof Timestamp?value.endsAt.toMillis():0;
  const limiterKey=typeof value?.limiterKey==="string"&&/^[a-f0-9]{64}$/.test(value.limiterKey)?value.limiterKey:"";
  return {active:!!limiterKey&&value?.enabled===true&&value?.consent===HELP_QA_CONSENT&&startedAt>0&&startedAt<=now&&
    endsAt>now&&endsAt>startedAt&&endsAt-now<=21*day,startedAt,endsAt,limiterKey};
}
export function helpQaStore(firestore:FirebaseFirestore.Firestore){
  const control=firestore.collection(HELP_QA_CONTROL).doc("active");
  return {
    async status(now:number){return settings((await control.get()).data(),now);},
    async apply(cmd:Command,now:number,source:string|null):Promise<Result>{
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
        if(!config.active||!source||current.get("withdrawn"))return "closed";
        const bucket=Math.floor(now/day);
        const digest=createHmac("sha256",Buffer.from(config.limiterKey,"hex")).update(bucket+":"+source).digest("hex");
        const ledger=firestore.collection(HELP_QA_CONTROL).doc("quota_"+bucket+"_"+digest);
        const tally=await tx.get(ledger);
        const submitted=current.get("turns")??{};
        const createdAt=current.get("createdAt");
        if(cmd.action==="record"&&(!current.exists||!(createdAt instanceof Timestamp)||createdAt.toMillis()<config.startedAt||
          createdAt.toMillis()+storedFor<=now))return "closed";
        if(cmd.action==="start"&&current.exists)return "closed";
        if(cmd.action==="record"&&Object.hasOwn(submitted,String(cmd.step)))return "duplicate";
        // Source and operation quotas are independent; one network cannot use another network's quota.
        // Only the short-lived daily HMAC is stored in the quota key, never in transcripts or responses.
        const field=cmd.action==="start"?"starts":"turns";
        const limit=field==="starts"?16:180;
        const count=tally.get(field)??0;
        if(!Number.isSafeInteger(count)||count<0||count>=limit)return "limited";
        tx.set(ledger,{[field]:count+1,expireAt:Timestamp.fromMillis((bucket+2)*day)},{merge:true});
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
      const source=helpQaClientSource(req.ips);
      if(cmd.action!=="withdraw"&&!source){res.status(503).json({ok:false});return;}
      const result=await store.apply(cmd,now,source);
      res.status(result==="closed"?409:result==="limited"?429:200).json({ok:["started","recorded","duplicate","withdrawn"].includes(result)});
    }catch{res.status(503).json({ok:false});}
  };
}
