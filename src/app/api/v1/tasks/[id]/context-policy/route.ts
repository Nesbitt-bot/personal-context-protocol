import { NextRequest } from 'next/server';
import { and, eq, inArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { db } from '@/lib/db';
import { tasks, pluginInstances, events } from '@/lib/schema';
import { authenticateUi, authErrorResponse } from '@/lib/ui-auth';
import { createId } from '@/lib/auth';
import { LifecycleError } from '@/lib/session-writer-lock';
import { type ContextPolicy } from '@/lib/task-context';
import { contextJson, contextError } from '@/lib/context-response';
import { boundedText } from '@/lib/bounded-body';
export const dynamic='force-dynamic';
import { launchKey } from '@/lib/launch-parent';
const schema=z.object({enabled:z.boolean(),instance_ids:z.array(z.string().min(1).max(100)).max(100),revision:z.number().int().nonnegative(),launch_key:launchKey.nullable().optional()}).strict();
export async function GET(request:NextRequest,{params}:{params:{id:string}}) {
  try {
    const auth=await authenticateUi(request);if('error' in auth)return authErrorResponse(auth);
    const [task]=await db.select().from(tasks).where(and(eq(tasks.id,params.id),eq(tasks.ownerUserId,auth.actor.userId)));
    if(!task) throw new LifecycleError('CONTEXT_POLICY_OWNER_REQUIRED',404);
    const [policy]=await db.execute<ContextPolicy>(sql`SELECT * FROM task_context_policies WHERE task_id=${params.id}`);
    const connections=await db.select({id:pluginInstances.id,label:pluginInstances.label,device_id:pluginInstances.deviceId}).from(pluginInstances)
      .where(and(eq(pluginInstances.ownerUserId,auth.actor.userId),eq(pluginInstances.revoked,false),eq(pluginInstances.purpose,'upload'),sql`${pluginInstances.credentialExpiresAt}>clock_timestamp()`));
    return contextJson({policy:policy ?? {task_id:params.id,enabled:false,instance_ids:[],revision:0},connections,inherited:!policy});
  }catch(error){return contextError(error);}
}
export async function PUT(request:NextRequest,{params}:{params:{id:string}}) {
  try {
    const auth=await authenticateUi(request);if('error' in auth)return authErrorResponse(auth);
    const body=schema.safeParse(await boundedText(request,16384).then(JSON.parse).catch(()=>null));
    if(!body.success)throw new LifecycleError('INVALID_CONTEXT_POLICY',400);
    const b=body.data;
    return await db.transaction(async tx=>{
      const [task]=await tx.select().from(tasks).where(and(eq(tasks.id,params.id),eq(tasks.ownerUserId,auth.actor.userId))).for('update');
      if(!task)throw new LifecycleError('CONTEXT_POLICY_OWNER_REQUIRED',404);
      const [old]=await tx.execute<ContextPolicy>(sql`SELECT * FROM task_context_policies WHERE task_id=${params.id}`);
      if((old?.revision ?? 0)!==b.revision)throw new LifecycleError('CONTEXT_POLICY_CHANGED');
      const ids=[...new Set(b.instance_ids)];
      const allowed=ids.length ? await tx.select({id:pluginInstances.id}).from(pluginInstances).where(and(inArray(pluginInstances.id,ids),eq(pluginInstances.ownerUserId,auth.actor.userId),eq(pluginInstances.revoked,false),eq(pluginInstances.purpose,'upload'),sql`${pluginInstances.credentialExpiresAt}>clock_timestamp()`)) : [];
      if(allowed.length!==ids.length || (b.enabled && !ids.length))throw new LifecycleError('CONTEXT_CONNECTION_NOT_ACCESSIBLE',403);
      const key=b.launch_key===undefined ? old?.launch_key ?? null : b.launch_key;
      if(key){
        await tx.execute(sql`SELECT pg_advisory_xact_lock(hashtext(${key}))`);
        const [other]=await tx.execute(sql`SELECT 1 FROM task_context_policies WHERE launch_key=${key} AND task_id<>${params.id} AND owner_user_id=${auth.actor.userId}`);
        if(other)throw new LifecycleError('PROJECT_ALREADY_ASSIGNED');
      }
      const [policy]=await tx.execute<ContextPolicy>(sql`INSERT INTO task_context_policies(task_id,owner_user_id,enabled,instance_ids,revision,launch_key) VALUES(${params.id},${auth.actor.userId},${b.enabled},${JSON.stringify(ids)}::jsonb,1,${key})
        ON CONFLICT(task_id) DO UPDATE SET enabled=excluded.enabled,instance_ids=excluded.instance_ids,launch_key=excluded.launch_key,revision=task_context_policies.revision+1,updated_at=clock_timestamp() RETURNING *`);
      await tx.insert(events).values({id:createId('evt'),action:'context.policy_updated',actor:`human:${auth.actor.userId}`,detailsJson:{task_id:params.id,revision:policy.revision,enabled:b.enabled,instance_ids:ids}});
      return contextJson({policy});
    });
  }catch(error){return contextError(error);}
}
