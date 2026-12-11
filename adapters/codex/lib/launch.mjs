import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
const exec=promisify(execFile);

export async function repositoryKey(cwd,git=exec){
  if(!cwd)return;
  try {
    const {stdout}=await git('git',['-C',cwd,'config','--get','remote.origin.url'],{timeout:1500,maxBuffer:4096});
    const raw=stdout.trim();
    const url=new URL(raw.includes('://')?raw:raw.replace(/^(?:[^@/]+@)?([\w.-]+):/,'ssh://$1/'));
    if(!['ssh:','https:','http:','git:'].includes(url.protocol))return;
    const key=`git:${url.hostname}${url.pathname.replace(/\/?$/,'').replace(/\.git$/i,'')}`.toLowerCase();
    if(key.length<=300 && /^git:[a-z0-9.-]+(?:\/[a-z0-9._-]+)+$/.test(key))return key;
  }catch{/* A local folder need not have a Git origin. */}
}
