import { describe, expect, it } from 'vitest';
import { buildForest, splitBranches } from '../src/components/tasks/board/forest';
import type { TaskItem } from '../src/lib/task-types';

function task(id: string, parent_id: string | null, last_activity_at: string): TaskItem {
  return {
    id,
    parent_id,
    topic_id: null,
    topic_title: null,
    title: id,
    description: null,
    completed: false,
    completed_at: null,
    priority: null,
    expected_turns: null,
    due_at: null,
    position: 0,
    created_at: last_activity_at,
    updated_at: last_activity_at,
    last_activity_at,
    project: null,
    project_ids: [],
    subtask_count: 0,
    session_count: 0,
    current_turns: 0,
    progress: null,
  };
}

describe('projects task forest', () => {
  it('keeps mixed branches intact and orders open siblings first',()=>{
    const done=(id:string,parent:string|null)=>({...task(id,parent,''),completed:true});
    const {activeForest,archivedForest}=splitBranches([done('root',null),done('closed','root'),task('open','root',''),done('archive',null)]);
    expect(activeForest.roots.map(t=>t.id)).toEqual(['root']);
    expect(activeForest.children.get('root')?.map(t=>t.id)).toEqual(['open','closed']);
    expect(archivedForest.roots.map(t=>t.id)).toEqual(['archive']);
  });
  it('keeps a recent active parent visible while its children stay available to collapse', () => {
    const forest = buildForest([
      task('child', 'parent', '2026-11-30T19:00:00Z'),
      task('parent', null, '2026-11-30T19:00:00Z'),
      task('other', null, '2026-11-29T19:00:00Z'),
    ]);
    expect(forest.roots.map((item) => item.id)).toEqual(['parent', 'other']);
    expect(forest.children.get('parent')?.map((item) => item.id)).toEqual(['child']);
  });

  it('promotes an orphaned active child when its completed parent is not in the active list', () => {
    const forest = buildForest([task('child', 'completed-parent', '2026-11-30T19:00:00Z')]);
    expect(forest.roots.map((item) => item.id)).toEqual(['child']);
  });
});
