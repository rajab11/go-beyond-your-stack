import { describe, expect, it } from 'vitest';
import { SkillGraph } from '../src/domain/graph.js';
import { catalog } from './support/catalog.js';

describe('SkillGraph', () => {
  it('loads the starter taxonomy from skills.json', async () => {
    const { graph } = await catalog();
    expect(graph.size).toBe(100);
    expect(graph.nameOf(26)).toBe('TypeScript');
    expect(graph.label(14)).toBe('SQL / PostgreSQL');
  });

  it('walks prerequisites transitively, prerequisites first', async () => {
    const { graph } = await catalog();
    const chain = graph.chainOf(163); // Nest.js -> TypeScript, Node.js -> JavaScript
    expect(chain).toContain(26);
    expect(chain).toContain(33);
    expect(chain).toContain(7);
    expect(chain.indexOf(7)).toBeLessThan(chain.indexOf(26));
  });

  it('measures depth from prerequisite chains', async () => {
    const { graph } = await catalog();
    expect(graph.depthOf(7)).toBe(0);
    expect(graph.depthOf(26)).toBe(1);
    expect(graph.depthOf(163)).toBe(2);
  });

  it('finds skills by name and taxonomy path', async () => {
    const { graph } = await catalog();
    expect(graph.search('postgres').map((skill) => skill.name)).toContain('PostgreSQL');
    expect(graph.search('sql').map((skill) => skill.name)).toContain('SQL');
    expect(graph.search('zzzz-nothing')).toHaveLength(0);
  });

  it('rejects prerequisite cycles instead of looping forever', () => {
    expect(
      () =>
        new SkillGraph(
          [
            { id: 1, name: 'A', parentId: null },
            { id: 2, name: 'B', parentId: null },
          ],
          { '1': [2], '2': [1] },
        ),
    ).toThrow(/cycle/i);
  });

  it('rejects prerequisites that point at unknown skills', async () => {
    const { graph } = await catalog();
    expect(() => graph.require(999_999)).toThrow(/not in the skill graph/i);
  });
});
