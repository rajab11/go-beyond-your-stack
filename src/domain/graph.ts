import { AppError } from './errors.js';
import type { SkillNode } from './types.js';

/**
 * Read-only skill graph: the taxonomy tree from `skills.json` plus prerequisite
 * edges. The taxonomy answers "what is part of what"; the edges answer "what do
 * I need first". Both are needed, so they are kept apart.
 */
export class SkillGraph {
  readonly #nodes = new Map<number, SkillNode>();
  readonly #prerequisites = new Map<number, number[]>();
  readonly #children = new Map<number, number[]>();
  readonly #depth = new Map<number, number>();

  constructor(
    nodes: readonly SkillNode[],
    prerequisites: Readonly<Record<string, readonly number[]>>,
  ) {
    for (const node of nodes) {
      if (this.#nodes.has(node.id)) {
        throw new AppError('invalid_graph', `duplicate skill id ${node.id}`, 500);
      }
      this.#nodes.set(node.id, node);
    }

    for (const [rawId, prereqs] of Object.entries(prerequisites)) {
      const id = Number(rawId);
      if (!this.#nodes.has(id)) {
        throw new AppError('invalid_graph', `prerequisites reference unknown skill ${rawId}`, 500);
      }
      for (const prereq of prereqs) {
        if (!this.#nodes.has(prereq)) {
          throw new AppError(
            'invalid_graph',
            `skill ${rawId} requires unknown skill ${prereq}`,
            500,
          );
        }
      }
      this.#prerequisites.set(id, [...new Set(prereqs)]);
    }

    for (const node of this.#nodes.values()) {
      if (node.parentId === null) continue;
      const siblings = this.#children.get(node.parentId) ?? [];
      siblings.push(node.id);
      this.#children.set(node.parentId, siblings);
    }

    this.#assertAcyclic();
  }

  get size(): number {
    return this.#nodes.size;
  }

  all(): SkillNode[] {
    return [...this.#nodes.values()].sort((a, b) => a.name.localeCompare(b.name));
  }

  get(id: number): SkillNode | undefined {
    return this.#nodes.get(id);
  }

  require(id: number): SkillNode {
    const node = this.#nodes.get(id);
    if (!node) {
      throw new AppError('not_found', `skill ${id} is not in the skill graph`, 404, { skillId: id });
    }
    return node;
  }

  nameOf(id: number): string {
    return this.require(id).name;
  }

  prerequisitesOf(id: number): readonly number[] {
    return this.#prerequisites.get(id) ?? [];
  }

  childrenOf(id: number): readonly number[] {
    return this.#children.get(id) ?? [];
  }

  /** Longest prerequisite chain below this skill. Roots are 0. */
  depthOf(id: number): number {
    const cached = this.#depth.get(id);
    if (cached !== undefined) return cached;

    const prereqs = this.prerequisitesOf(id);
    const depth = prereqs.length === 0 ? 0 : 1 + Math.max(...prereqs.map((p) => this.depthOf(p)));
    this.#depth.set(id, depth);
    return depth;
  }

  /** Full prerequisite chain, prerequisites before dependents. */
  chainOf(id: number): number[] {
    const seen = new Set<number>();
    const visit = (current: number): void => {
      for (const prereq of this.prerequisitesOf(current)) {
        if (seen.has(prereq)) continue;
        visit(prereq);
        seen.add(prereq);
      }
    };
    visit(id);
    seen.delete(id);
    return [...seen];
  }

  /** Human readable taxonomy path, for example `SQL / PostgreSQL`. */
  label(id: number): string {
    const parts: string[] = [];
    let node: SkillNode | undefined = this.get(id);
    const guard = new Set<number>();
    while (node && !guard.has(node.id)) {
      guard.add(node.id);
      parts.unshift(node.name);
      node = node.parentId === null ? undefined : this.get(node.parentId);
    }
    return parts.join(' / ');
  }

  search(query: string, limit = 20): SkillNode[] {
    const needle = query.trim().toLowerCase();
    if (needle.length === 0) return this.all().slice(0, limit);

    const scored = this.all().map((node) => {
      const name = node.name.toLowerCase();
      const label = this.label(node.id).toLowerCase();
      let score = 0;
      if (name === needle) score = 100;
      else if (name.startsWith(needle)) score = 70;
      else if (name.includes(needle)) score = 50;
      else if (label.includes(needle)) score = 25;
      return { node, score };
    });

    return scored
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score || a.node.name.localeCompare(b.node.name))
      .slice(0, limit)
      .map((entry) => entry.node);
  }

  #assertAcyclic(): void {
    const state = new Map<number, 'visiting' | 'done'>();

    const visit = (id: number, trail: number[]): void => {
      const current = state.get(id);
      if (current === 'done') return;
      if (current === 'visiting') {
        const cycle = [...trail.slice(trail.indexOf(id)), id].join(' -> ');
        throw new AppError('invalid_graph', `prerequisite cycle: ${cycle}`, 500);
      }
      state.set(id, 'visiting');
      for (const prereq of this.prerequisitesOf(id)) visit(prereq, [...trail, id]);
      state.set(id, 'done');
    };

    for (const id of this.#nodes.keys()) visit(id, []);
  }
}
