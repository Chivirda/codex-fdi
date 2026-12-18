import { describe, expect, it } from 'vitest';
import { generateDraft } from '../src/export/serialize';
import { generateDeclarations } from '../src/css/generate';
import { minimalTree, treeNode } from './fixtures/tree/minimal';
function textTree(text = 'Hello') { const tree = minimalTree(); tree.nodes.child!.inspector = { id: 'child', name: 'Text', type: 'TEXT', characters: text,
  width: 80, height: 20, typography: { fontFamily: 'Averta CY', fontSize: 16 }, warnings: [] }; return tree; }
describe('bounded HTML/CSS draft serialization', () => {
  it('escapes HTML and preserves exact whitespace/newlines/Unicode without synthetic inner indentation', () => {
    const result = generateDraft(textTree('  A & B\n世界 👋 <script>"x"</script>\r '), { blockClass: 'card' });
    expect(result.status).toBe('draft');
    expect(result.html).toContain('<p class="card__text">  A &amp; B\n世界 👋 &lt;script&gt;&quot;x&quot;&lt;/script&gt;&#13; </p>');
    expect(result.css).toContain('white-space: pre-wrap;'); expect(result.html).not.toContain('<script>');
  });
  it('serializes empty TEXT and explicit button tags with type=button', () => {
    const result = generateDraft(textTree(''), { blockClass: 'button', tags: { root: 'button' } });
    expect(result.html).toContain('<button class="button" type="button">');
    expect(result.html).toContain('<span class="button__text"></span>');
    expect(result.css).toContain('appearance: none;'); expect(result.css).toContain('display: inline-block;');
  });
  it('reuses every generator declaration and preserves explicit nested flex in scoped rules', () => {
    const tree = textTree(); tree.nodes.root!.inspector!.layout = { direction: 'row', gap: 8, padding: [1, 2, 3, 4] };
    const result = generateDraft(tree, { blockClass: 'card' });
    for (const node of Object.values(tree.nodes)) for (const d of generateDeclarations(node.inspector!)) expect(result.css).toContain(d.declaration);
    expect(result.css).toContain('.card .card__text {'); expect(result.css).toContain('display: flex;'); expect(result.css).not.toContain('position: absolute');
  });
  it('keeps partial branch markers in the copied markup and exclusions explicit', () => {
    const tree = textTree(); tree.nodes.root!.branch = { status: 'truncated', reason: 'node-limit', omittedChildren: 5 }; tree.completeness = 'partial';
    tree.diagnostics = [{ code: 'TREE_TRUNCATED', severity: 'warning', nodeId: 'root', revision: 2, message: '5 children omitted' }];
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.html).toContain('Branch truncated: name="root"; type="FRAME"; node="root"; reason="node-limit"; omittedChildren=5.'); expect(result.plan.diagnostics.some(d => d.code === 'PARTIAL_BRANCH')).toBe(true);
  });
  it('omits hidden descendants even when they were included for inspection', () => {
    const tree = textTree(); tree.includeHidden = true; tree.nodes.child!.visible = false;
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.plan.excludedIds).toEqual(['child']); expect(result.html).not.toContain('Hello'); expect(result.css).not.toContain('.card__text');
    expect(result.html).not.toContain('Source omitted'); expect(result.html).not.toContain('node="child"');
    expect(result.plan.diagnostics.some(d => d.omission?.reason === 'hidden')).toBe(true);
  });
  it('blocks invalid snapshot, semantic decisions and unrepresentable Unicode', () => {
    const tree = textTree(); tree.nodes.root!.childIds.push('unknown');
    expect(generateDraft(tree, { blockClass: 'card' })).toMatchObject({ status: 'blocked', html: '', css: '' });
    expect(generateDraft(textTree(), { blockClass: 'card', tags: { root: 'p', child: 'h1' } }).status).toBe('blocked');
    for (const content of ['\u0000', '\ud800']) expect(generateDraft(textTree(content), { blockClass: 'card' }).status).toBe('blocked');
  });
  it('does not include source names/IDs inside executable comments and emits no asset URLs', () => {
    const tree = textTree(); tree.nodes.child!.inspector!.name = '--><img src=https://evil.test>'; tree.nodes.child!.inspector!.type = 'VECTOR'; delete tree.nodes.child!.inspector!.characters;
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.status).toBe('draft'); expect(result.html).not.toContain('<img');
    for (const comment of result.html.matchAll(/<!--([\s\S]*?)-->/g)) { expect(comment[1]).not.toMatch(/--|[<>]/); } expect(result.css).not.toContain('url(');
  });
  it.each(['Arrow-right', '---!><script>alert(1)</script><!--', 'Иконка "Далее"\n-->', 'x--!>y'])('safely identifies manual graphic references in comments: %s', name => {
    const tree = minimalTree(); tree.nodes.child!.inspector!.name = name; tree.nodes.child!.inspector!.type = 'VECTOR';
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.status).toBe('draft'); expect(result.html).toContain('Asset: name='); expect(result.html).toContain('type="VECTOR"; node="child"; class=');
    const comments = [...result.html.matchAll(/<!--([\s\S]*?)-->/g)]; expect(comments).toHaveLength(2);
    for (const comment of comments) expect(comment[1]).not.toMatch(/--|[<>]/);
    expect(result.plan.diagnostics.find(d => d.code === 'ASSET_REFERENCE')?.sourceName).toBe(name);
  });
  it('encodes hostile source IDs and type strings without comment breakout', () => {
    const tree = minimalTree(), id = 'x--><script>'; const child = tree.nodes.child!;
    delete tree.nodes.child; child.id = id; child.inspector!.id = id; child.inspector!.type = 'TYPE--!><script>';
    tree.nodes[id] = child; tree.nodes.root!.childIds = [id]; tree.sourceOrder = ['root', id];
    const result = generateDraft(tree, { blockClass: 'card' }); expect(result.status).toBe('draft');
    for (const comment of result.html.matchAll(/<!--([\s\S]*?)-->/g)) expect(comment[1]).not.toMatch(/--|[<>]/);
    expect(result.html).not.toContain('<script>');
    expect(result.plan.diagnostics.find(d => d.code === 'SOURCE_EXCLUDED')?.nodeId).toBe(id);
  });
  it('does not invent missing name/type for inaccessible nodes', () => {
    const tree = minimalTree(); delete tree.nodes.child!.inspector;
    tree.nodes.child!.branch = { status: 'omitted', reason: 'unavailable', omittedChildren: null }; tree.completeness = 'partial';
    tree.diagnostics = [{ code: 'NODE_UNAVAILABLE', severity: 'warning', nodeId: 'child', revision: 2, message: 'Unavailable' }];
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.status).toBe('draft'); expect(result.html).toContain('name=unavailable; type=unavailable; node="child"; reason="unavailable"');
  });
  it('emits three manual asset references and keeps three hidden nodes in diagnostics only', () => {
    const tree = minimalTree(); tree.nodes = { root: treeNode('root') }; tree.sourceOrder = ['root']; tree.completeness = 'partial';
    for (let i = 0; i < 3; i++) {
      const graphic = `icon${i}`, hidden = `hidden${i}`;
      tree.nodes[graphic] = treeNode(graphic, 'root'); tree.nodes[graphic]!.inspector!.type = 'VECTOR';
      tree.nodes[hidden] = treeNode(hidden, 'root'); tree.nodes[hidden]!.visible = false; delete tree.nodes[hidden]!.inspector;
      tree.nodes[hidden]!.branch = { status: 'omitted', reason: 'hidden', omittedChildren: null };
      tree.diagnostics.push({ code: 'HIDDEN_BRANCH_UNREAD', severity: 'info', nodeId: hidden, revision: 2, message: 'Hidden' });
      tree.nodes.root!.childIds.push(graphic, hidden); tree.sourceOrder.push(graphic, hidden);
    }
    const result = generateDraft(tree, { blockClass: 'header' });
    expect(result.status).toBe('draft'); expect([...result.html.matchAll(/<!-- Asset:/g)]).toHaveLength(3);
    expect(result.html).not.toContain('hidden'); expect(result.html).not.toContain('Source omitted');
    expect(result.html).not.toMatch(/<(?:img|svg)\b|src=|href=/); for (let i = 0; i < 3; i++) expect(result.css).not.toContain(`.header__icon${i}`);
    expect(result.plan.excludedIds).toHaveLength(6); expect(result.plan.diagnostics.filter(d => d.omission?.reason === 'hidden')).toHaveLength(3);
  });
  it('returns no copyable markup for an entirely hidden root', () => {
    const tree = textTree(); tree.includeHidden = true; tree.nodes.root!.visible = false;
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result).toMatchObject({ status: 'draft', html: '', css: '' }); expect(result.plan.excludedIds).toEqual(['root', 'child']);
  });
  it('keeps an image-fill reference inside its container without losing overlay children', () => {
    const tree = textTree(); tree.nodes.root!.inspector!.hasImageFill = true;
    const result = generateDraft(tree, { blockClass: 'hero' });
    expect(result.html).toContain('<div class="hero">\n  <!-- Asset: name="root"; type="FRAME"; node="root"; kind="image-fill"; class="hero". -->');
    expect(result.html).toContain('<p class="hero__text">Hello</p>'); expect(result.html).not.toMatch(/<(?:img|svg)\b|src=|url\(/);
    expect(result.css).toContain('.hero {'); expect(result.plan.excludedIds).toEqual([]);
    expect(result.plan.diagnostics.some(d => d.code === 'ASSET_REFERENCE')).toBe(true);
  });
  it('preserves TEXT whitespace when an image fill is marked inside the text element', () => {
    const tree = textTree('  Hi\n world '); tree.nodes.child!.inspector!.hasImageFill = true;
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result.html).toContain('kind="image-fill"; class="card__text". -->  Hi\n world </p>');
  });
  it('bounds output after HTML escaping, without returning a silently truncated fragment', () => {
    const tree = minimalTree(); tree.nodes = { root: treeNode('root') }; tree.sourceOrder = ['root'];
    for (let i = 0; i < 8; i++) { const id = `text${i}`; tree.nodes[id] = treeNode(id, 'root'); tree.nodes[id]!.inspector = { id, name: id, type: 'TEXT', characters: '&'.repeat(64000), warnings: [] }; tree.nodes.root!.childIds.push(id); tree.sourceOrder.push(id); }
    const result = generateDraft(tree, { blockClass: 'card' });
    expect(result).toMatchObject({ status: 'blocked', html: '', css: '' }); expect(result.plan.diagnostics.some(d => d.code === 'EXPORT_LIMIT')).toBe(true);
  });
});
