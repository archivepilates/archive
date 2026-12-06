export const isHelpProductId=value=>typeof value==='string'&&/^[1-9][0-9]{0,15}$/u.test(value);

const reviewReasons=new Set(['catalog_missing','class_or_type_mismatch','title_mismatch',
  'source_variant_conflict','unsupported_class_pass']);
export const maxHelpReviewProducts=512;
const timestamp=value=>typeof value==='string'&&Number.isFinite(Date.parse(value))&&new Date(value).toISOString()===value;
const exactKeys=(value,keys)=>value&&typeof value==='object'&&!Array.isArray(value)
  &&Object.keys(value).length===keys.length&&keys.every(key=>Object.hasOwn(value,key));
const validReasons=reasons=>Array.isArray(reasons)&&reasons.length>0&&reasons.length<=reviewReasons.size
  &&reasons.every((reason,i)=>reviewReasons.has(reason)&&(i===0||reasons[i-1]<reason));

export function mergeHelpProductEvidence(previous,observedAt,evidence){
  const validEvidence=entry=>exactKeys(entry,['productId','reasons'])&&isHelpProductId(entry.productId)&&validReasons(entry.reasons);
  const validEntry=entry=>exactKeys(entry,['productId','reasons','firstSeenAt','lastSeenAt'])
    &&isHelpProductId(entry.productId)&&validReasons(entry.reasons)&&timestamp(entry.firstSeenAt)
    &&timestamp(entry.lastSeenAt)&&entry.firstSeenAt<=entry.lastSeenAt&&entry.lastSeenAt<=previous.observedAt;
  const sortedUnique=(entries,validate)=>Array.isArray(entries)&&entries.length<=maxHelpReviewProducts
    &&entries.every((entry,i)=>validate(entry)&&(i===0||entries[i-1].productId<entry.productId));
  if(!timestamp(observedAt)||!sortedUnique(evidence,validEvidence)
    ||(previous!==undefined&&(!exactKeys(previous,['version','observedAt','products'])
      ||previous.version!==1||!timestamp(previous.observedAt)||previous.observedAt>observedAt
      ||!sortedUnique(previous.products,validEntry))))throw Error('roster_product_review_unverified');
  if(!previous&&!evidence.length)return undefined;
  const products=new Map((previous?.products??[]).map(entry=>[entry.productId,entry]));
  for(const {productId,reasons} of evidence){
    products.set(productId,{productId,reasons,firstSeenAt:products.get(productId)?.firstSeenAt??observedAt,lastSeenAt:observedAt});
  }
  if(products.size>maxHelpReviewProducts)throw Error('roster_product_review_unverified');
  const next={version:1,observedAt,products:[...products.values()].sort((a,b)=>a.productId.localeCompare(b.productId))};
  if(previous?.observedAt===observedAt){
    const active=previous.products.filter(entry=>entry.lastSeenAt===observedAt);
    if(active.length!==evidence.length||active.some((entry,i)=>entry.productId!==evidence[i].productId
      ||entry.reasons.join(',')!==evidence[i].reasons.join(',')))throw Error('roster_product_review_unverified');
    return previous;
  }
  return next;
}
