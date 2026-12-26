import { compare } from './order.js';

export interface Cycle {
  /** All nodes that can reach each other, sorted. */
  members: string[];
  /** One shortest loop as an example: the last node links back to the first. */
  path: string[];
}

type Links = Map<string, Set<string>>;

function addLink(links: Links, from: string, to: string): void {
  const targets = links.get(from);
  if (targets) targets.add(to);
  else links.set(from, new Set([to]));
}

/** Nodes in the order in which a depth-first walk leaves them. No recursion: chains can be long. */
function finishOrder(links: Links, starts: Iterable<string>, seen: Set<string>): string[] {
  const order: string[] = [];
  for (const start of starts) {
    if (seen.has(start)) continue;
    seen.add(start);
    const stack = [{ id: start, next: (links.get(start) ?? new Set<string>()).values() }];
    for (let top = stack.at(-1); top; top = stack.at(-1)) {
      const { value, done } = top.next.next();
      if (done) {
        order.push(top.id);
        stack.pop();
      } else if (!seen.has(value)) {
        seen.add(value);
        stack.push({ id: value, next: (links.get(value) ?? new Set<string>()).values() });
      }
    }
  }
  return order;
}

function shortestLoop(links: Links, members: ReadonlySet<string>, start: string): string[] {
  const previous = new Map<string, string>();
  const queue = [start];
  for (const id of queue) {
    for (const next of links.get(id) ?? []) {
      if (next === start) {
        const path = [id];
        for (let at = id; at !== start; path.unshift(at)) at = previous.get(at) ?? start;
        return path;
      }
      if (members.has(next) && !previous.has(next)) {
        previous.set(next, id);
        queue.push(next);
      }
    }
  }
  return [start];
}

/** Groups of nodes that depend on each other, and nodes that depend on themselves. */
export function findCycles(edges: Iterable<{ from: string; to: string }>): Cycle[] {
  const forward: Links = new Map();
  const backward: Links = new Map();
  for (const { from, to } of edges) {
    addLink(forward, from, to);
    addLink(backward, to, from);
  }

  const order = finishOrder(forward, forward.keys(), new Set()).reverse();
  const assigned = new Set<string>();
  const cycles: Cycle[] = [];
  for (const id of order) {
    const members = finishOrder(backward, [id], assigned).sort(compare);
    const [first] = members;
    if (first === undefined) continue;
    if (members.length > 1 || forward.get(first)?.has(first)) {
      cycles.push({ members, path: shortestLoop(forward, new Set(members), first) });
    }
  }
  return cycles.sort((a, b) => compare(a.members[0] ?? '', b.members[0] ?? ''));
}
