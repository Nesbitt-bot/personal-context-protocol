import { taskContext } from './task-context.mjs';
const [adapter,id,action,value,after='0',snapshot]=process.argv.slice(2);
const enc=encodeURIComponent;
try {
  const path={manifest:`?offset=${enc(value || '0')}`,search:`/search?q=${enc(value || '')}`,
    history:`/sources/${enc(value)}/messages?after=${enc(after)}${snapshot?'&snapshot='+enc(snapshot):''}`}[action];
  if(action!=='title' && typeof path!=='string')throw Error();
  console.log(await taskContext({adapter,id,title:action==='title'?value:undefined,path}) || 'No shared brief.');
}catch{console.error('Unable to read task context: adapter / check native ID, title, connection and run.');process.exitCode=1;}
