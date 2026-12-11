import { NextRequest } from 'next/server';
import { sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { events } from '@/lib/schema';
import { createId } from '@/lib/auth';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { LifecycleError } from '@/lib/session-writer-lock';
import { contextJson, contextError } from '@/lib/context-response';
import { boundedText } from '@/lib/bounded-body';

export const dynamic='force-dynamic';
const schema=z.object({revision:z.number().int().nonnegative(),goal:z.string().trim().min(1).max(1500),
  constraints:z.string().max(1500), acceptance:z.string().max(1500),
  sources:z.array(z.string().trim().min(1).max(200)).max(12)}).strict();

async function brief(request:NextRequest,{params:{id}}:{params:{id:string}}){
  try {
    const auth=await authenticateUi(request);
    if('error' in auth)return authErrorResponse(auth);
    const owner=auth.actor.userId;
    const data=request.method==='PUT'?schema.safeParse(await boundedText(request,32768).then(JSON.parse).catch(()=>null)):null;
    return await db.transaction(async tx=>{
      const [task]=await tx.execute(sql`SELECT id FROM tasks WHERE id=${id} AND owner_user_id=${owner} FOR UPDATE`);
      if(!task)throw new LifecycleError('BRIEF_OWNER_REQUIRED',404);
      const [latest]=await tx.execute<{revision:number;body:object}>(sql`SELECT revision,body FROM task_published_briefs WHERE task_id=${id} ORDER BY revision DESC LIMIT 1`);
      if(!data)return contextJson(latest ?? {revision:0,body:null});
      if(!data.success)throw new LifecycleError('INVALID_BRIEF',400);
      const {revision,...body}=data.data;
      if(revision!==(latest?.revision ?? 0))throw new LifecycleError('BRIEF_CHANGED');
      for(const message of body.sources){
        const [source]=await tx.execute(sql`SELECT m.id FROM messages m JOIN sessions s ON s.id=m.session_id
          WHERE m.id=${message} AND s.task_id=${id} AND s.owner_user_id=${owner} AND NOT s.archived AND s.class<>'group' FOR SHARE`);
        if(!source)throw new LifecycleError('BRIEF_SOURCE_INACCESSIBLE',404);
      }
      await tx.execute(sql`INSERT INTO task_published_briefs(task_id,revision,publisher,body) VALUES (${id},${revision+1},${owner},${JSON.stringify(body)}::jsonb)`);
      await tx.insert(events).values({id:createId('evt'),actor:`human:${owner}`,action:'context.published',detailsJson:{task_id:id,revision:revision+1}});
      return contextJson({revision:revision+1,body});
    });
  }catch(error){return contextError(error);}
}
export { brief as GET, brief as PUT };
