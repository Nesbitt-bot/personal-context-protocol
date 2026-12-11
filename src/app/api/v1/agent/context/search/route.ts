import { NextRequest } from 'next/server';
import { resolveContextGrant } from '@/lib/task-context';
import { contextJson, contextError } from '@/lib/context-response';
import { searchSessions } from '@/lib/session-search';
import { LifecycleError } from '@/lib/session-writer-lock';

export const dynamic='force-dynamic';
export async function GET(request:NextRequest){
  try {
    const token=request.headers.get('authorization')?.replace(/^Bearer /,'') || '';
    const scope=await resolveContextGrant(token);
    const q=request.nextUrl.searchParams.get('q')?.trim();
    if(!q || q.length>500)throw new LifecycleError('INVALID_CONTEXT_QUERY',400);
    const ranked=await searchSessions(q,scope.sources.map(s=>s.id));
    const current=await resolveContextGrant(token);
    const matches=ranked.ids.flatMap(id=>{
      const hit=current.sources.find(s=>s.id===id);
      return hit?[{session_id:id,task_id:hit.task_id,title:hit.title,sync_state:hit.state}]:[];
    });
    return contextJson({semantic:ranked.semantic,matches});
  }catch(error){return contextError(error);}
}
