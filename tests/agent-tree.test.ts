import { expect, it } from 'vitest';
import { agentTree } from '../src/components/dashboard/agent-tree';
import type { Session } from '../src/components/dashboard/types';

it('traverses only the selected visible family and remains stack-safe at depth 10000', () => {
  const chain = Array.from({length:10001}, (_,i) => ({id:String(i),parent_session_id:String(i-1)} as Session));
  const family = agentTree([...chain, {id:'other'} as Session],chain[9999]);
  expect(family).toHaveLength(chain.length);
  expect(family[0].session.id).toBe('0');
  expect(family[10000].depth).toBe(10000);
  chain[0].parent_session_id='10';
  expect(agentTree(chain,chain[1])).toHaveLength(chain.length);
});
