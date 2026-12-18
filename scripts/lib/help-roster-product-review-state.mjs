import {randomUUID} from 'node:crypto';
import {constants} from 'node:fs';
import {lstat,mkdir,open,realpath,rename,unlink} from 'node:fs/promises';
import {join} from 'node:path';
import {mergeHelpProductEvidence} from '../../services/archive-help-member-access/help-roster-product-evidence.mjs';

const maxBytes=262144;
const owned=(stat,mask)=>stat.uid===process.getuid()&&!(stat.mode&mask);

async function readState(file){
  let fd;
  try{
    fd=await open(file,constants.O_RDONLY|constants.O_NONBLOCK|constants.O_NOFOLLOW);
  }catch(error){
    if(error.code==='ENOENT')return undefined;
    throw error;
  }
  try{
    const stat=await fd.stat();
    if(!stat.isFile()||!owned(stat,0o077)||stat.nlink!==1||stat.size>maxBytes)throw Error('unsafe_review_state');
    const raw=Buffer.alloc(stat.size+1);
    const {bytesRead}=await fd.read(raw,0,raw.length,0);
    const after=await fd.stat();
    if(bytesRead!==stat.size||after.size!==stat.size||after.mtimeMs!==stat.mtimeMs)throw Error('unstable_review_state');
    return JSON.parse(raw.subarray(0,bytesRead).toString('utf8'));
  }finally{await fd.close();}
}

// Called only from the existing serialized hourly runner, before the database publish.
export async function stageHelpProductReview(stateRoot,{observedAt,evidence,apply}){
  try{
    const parent=await lstat(stateRoot);
    if(!parent.isDirectory()||!owned(parent,0o022)||await realpath(stateRoot)!==stateRoot)throw Error('unsafe_review_path');
    const dir=join(stateRoot,'help-roster-product-review');
    let directory=await lstat(dir).catch(error=>error.code==='ENOENT'?null:Promise.reject(error));
    if(directory&&(!directory.isDirectory()||!owned(directory,0o077)))throw Error('unsafe_review_directory');
    const file=join(dir,'products.json');
    const previous=directory?await readState(file):undefined;
    const next=mergeHelpProductEvidence(previous,observedAt,evidence);
    if(!apply||next===previous)return;
    if(!directory){
      await mkdir(dir,{mode:0o700});
      directory=await lstat(dir);
      if(!directory.isDirectory()||!owned(directory,0o077))throw Error('unsafe_review_directory');
    }
    const body=JSON.stringify(next,null,2)+'\n';
    if(Buffer.byteLength(body)>maxBytes)throw Error('oversize_review_state');
    const temp=join(dir,'.products-'+randomUUID()+'.tmp');
    const fd=await open(temp,'wx',0o600);
    try{
      try{
        await fd.writeFile(body,'utf8');
        await fd.sync();
      }finally{await fd.close();}
      await rename(temp,file);
    }finally{
      await unlink(temp).catch(error=>{if(error.code!=='ENOENT')throw error;});
    }
  }catch{
    throw Error('roster_product_review_unverified');
  }
}
