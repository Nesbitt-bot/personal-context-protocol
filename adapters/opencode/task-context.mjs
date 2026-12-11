import { taskContext } from '../core/task-context.mjs';

export const PcpTaskContext=async({client,directory})=>{
  const live=new Set();
  async function close(id){
    if(live.delete(id))await taskContext({adapter:'opencode',id,end:true});
  }
  return {
    'experimental.chat.system.transform':async({sessionID:id},output)=>{
      if(!id)return;
      try {
        const {data}=await client.session.get({path:{id}});
        if(!data || data.metadata?.imported)return;
        const text=await taskContext({adapter:'opencode',id,parent:data.parentID,cwd:data.directory || directory});
        live.add(id);
        if(text)output.system.push(text);
      }catch{console.warn('Unable to load shared goals: OpenCode / PCP connection or lease unavailable.');}
    },
    event:async({event})=>{
      if(event.type==='session.deleted')await close(event.properties.info.id);
      if(event.type==='server.instance.disposed')await Promise.allSettled([...live].map(close));
    },
  };
};
