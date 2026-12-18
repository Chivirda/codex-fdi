import { describe, expect, it } from 'vitest';
import { createStructurePlan } from '../src/structure/plan';
import { minimalTree, treeNode } from './fixtures/tree/minimal';
import type { HTMLTag } from '../src/shared/export';
function textTree() { const data = minimalTree(); data.nodes.child!.inspector = { id: 'child', name: 'Text', type: 'TEXT', characters: 'Hello', warnings: [] }; return data; }
describe('explicit HTML structure and BEM names', () => {
  it('proposes div/p from node types, never headings/buttons from layer names', () => {
    const data = textTree(); data.nodes.root!.inspector!.name = 'button'; data.nodes.child!.inspector!.name = 'H1 title';
    const plan = createStructurePlan(data, { blockClass: 'cookie-banner' });
    expect(plan.nodes.map(n => [n.tag, n.className])).toEqual([['div', 'cookie-banner'], ['p', 'cookie-banner__h1-title']]);
  });
  it('uses one block namespace at every depth, disambiguates duplicates and allows explicit element names', () => {
    const data = textTree(); data.nodes.root!.childIds.push('a'); data.nodes.a = treeNode('a', 'root', ['b']); data.nodes.a.inspector!.name = 'Text';
    data.nodes.b = treeNode('b', 'a'); data.nodes.b.inspector!.name = 'Text'; data.sourceOrder.push('a', 'b');
    const plan = createStructurePlan(data, { blockClass: 'cookie-banner', elements: { b: 'button-label' } });
    expect(plan.nodes.map(n => n.className)).toEqual(['cookie-banner', 'cookie-banner__text', 'cookie-banner__text-2', 'cookie-banner__button-label']);
    expect(new Set(plan.nodes.map(n => n.className)).size).toBe(4);
  });
  it('chooses span descendants in an explicitly selected button and blocks nested buttons', () => {
    const data = textTree();
    expect(createStructurePlan(data, { blockClass: 'btn', tags: { root: 'button' } }).nodes.map(n => n.tag)).toEqual(['button', 'span']);
    expect(createStructurePlan(data, { blockClass: 'btn', tags: { root: 'button', child: 'button' } }).blocked).toBe(true);
    expect(createStructurePlan(data, { blockClass: 'btn', tags: { root: 'button', child: 'h1' } }).blocked).toBe(true);
  });
  it('supports explicit headings/semantic containers but rejects arbitrary tag injection', () => {
    const data = textTree();
    expect(createStructurePlan(data, { blockClass: 'hero', tags: { root: 'header', child: 'h1' } }).nodes.map(n => n.tag)).toEqual(['header', 'h1']);
    expect(createStructurePlan(data, { blockClass: 'hero', tags: { root: 'script' as HTMLTag } }).blocked).toBe(true);
  });
  it.each(['.card', 'a b', '1card', 'x"onclick="evil', 'x{}', 'x'.repeat(81)])('rejects an unsafe/ambiguous base class: %s', blockClass => {
    expect(createStructurePlan(textTree(), { blockClass }).blocked).toBe(true);
  });
  it('rejects stale node decisions and invalid BEM element identifiers', () => {
    expect(createStructurePlan(textTree(), { blockClass: 'card', tags: { removed: 'div' } }).blocked).toBe(true);
    expect(createStructurePlan(textTree(), { blockClass: 'card', elements: { child: 'text onclick' } }).blocked).toBe(true);
  });
  it('records hidden/unsupported exclusions without dropping source mapping silently', () => {
    const data = minimalTree(); data.nodes.child!.inspector!.type = 'VECTOR'; data.nodes.child!.branch = { status: 'unsupported', reason: 'shape', omittedChildren: null };
    data.completeness = 'partial'; data.diagnostics = [{ code: 'NODE_UNSUPPORTED', severity: 'warning', nodeId: 'child', revision: 2, message: 'Vector' }];
    const plan = createStructurePlan(data, { blockClass: 'card' });
    expect(plan.excludedIds).toEqual(['child']); expect(plan.nodes[1]?.placeholder).toBeTruthy(); expect(plan.blocked).toBe(false);
  });
  it('distinguishes hidden, masks, unsupported types and unrecorded properties', () => {
    const vector = minimalTree(); vector.nodes.child!.inspector!.type = 'VECTOR';
    const v = createStructurePlan(vector, { blockClass: 'card' }).diagnostics.find(d => d.code === 'ASSET_REFERENCE')!;
    expect(v).toMatchObject({ nodeId: 'child', sourceName: 'child', sourceType: 'VECTOR', omission: { reason: 'unsupported-type' } });
    vector.nodes.child!.branch = { status: 'unsupported', reason: 'mask', omittedChildren: 0 }; vector.completeness = 'partial';
    vector.diagnostics = [{ code: 'NODE_UNSUPPORTED', severity: 'warning', nodeId: 'child', revision: 2, message: 'Mask' }];
    expect(createStructurePlan(vector, { blockClass: 'card' }).nodes[1]?.omission).toEqual({ reason: 'unsupported-branch', detail: 'mask' });
    delete vector.nodes.child!.inspector;
    expect(createStructurePlan(vector, { blockClass: 'card' }).nodes[1]?.omission).toEqual({ reason: 'unsupported-branch', detail: 'mask' });
    vector.nodes.child!.branch = { status: 'truncated', reason: 'string-limit', omittedChildren: 0 };
    vector.diagnostics[0]!.code = 'TREE_TRUNCATED';
    expect(createStructurePlan(vector, { blockClass: 'card' }).nodes[1]?.omission).toEqual({ reason: 'string-limit' });
  });
  it('explains descendant exclusions using the original excluded ancestor', () => {
    const tree = minimalTree(); tree.includeHidden = true; tree.nodes.child!.visible = false; tree.nodes.child!.childIds = ['nested'];
    tree.nodes.nested = treeNode('nested', 'child', ['deep']); tree.nodes.deep = treeNode('deep', 'nested'); tree.sourceOrder.push('nested', 'deep');
    const plan = createStructurePlan(tree, { blockClass: 'card' });
    expect(plan.excludedIds).toEqual(['child', 'nested', 'deep']);
    expect(plan.diagnostics.find(d => d.nodeId === 'deep')).toMatchObject({ code: 'ANCESTOR_EXCLUDED', sourceName: 'deep', omission: { reason: 'ancestor-excluded', ancestorId: 'child' } });
  });
  it.each(['VECTOR', 'BOOLEAN_OPERATION', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR'])('retains a manual graphic marker for %s without choosing a file format', type => {
    const tree = minimalTree(); tree.nodes.child!.inspector!.type = type;
    const plan = createStructurePlan(tree, { blockClass: 'card' });
    expect(plan.nodes[1]?.placeholderKind).toBe('asset'); expect(plan.diagnostics.some(d => d.code === 'ASSET_REFERENCE')).toBe(true);
  });
  it('does not guess assets for unavailable data, masks or arbitrary unsupported types', () => {
    const tree = minimalTree(); tree.nodes.child!.inspector!.type = 'UNSUPPORTED_CUSTOM';
    expect(createStructurePlan(tree, { blockClass: 'card' }).nodes[1]?.placeholderKind).toBe('omitted');
    tree.nodes.child!.inspector!.type = 'VECTOR'; tree.nodes.child!.branch = { status: 'unsupported', reason: 'mask', omittedChildren: null };
    tree.completeness = 'partial'; tree.diagnostics = [{ code: 'NODE_UNSUPPORTED', severity: 'warning', nodeId: 'child', revision: 2, message: 'Mask' }];
    expect(createStructurePlan(tree, { blockClass: 'card' }).nodes[1]?.placeholderKind).toBe('omitted');
  });
  it('does not infer positions/absolute layout and is deterministic without mutating input', () => {
    const data = textTree(), before = JSON.stringify(data), options = { blockClass: 'card', elements: { child: 'text' } };
    const first = createStructurePlan(data, options);
    expect(first).toEqual(createStructurePlan(data, options)); expect(JSON.stringify(data)).toBe(before);
    expect(first.diagnostics.some(d => d.code === 'LAYOUT_UNCONFIRMED')).toBe(true);
  });
});
