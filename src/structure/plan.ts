import { HTML_TAGS, validBlockClass, validElementName, type ExportOptions, type HTMLTag, type StructurePlan, type SourceOmission } from '../shared/export';
import { parseTreeSnapshot, type TreeSnapshot } from '../shared/tree';
const containers = new Set(['FRAME', 'GROUP', 'COMPONENT', 'INSTANCE', 'COMPONENT_SET', 'SECTION']);
// Graphic identity is evidence for a manual reference, not a chosen format/file.
const graphicTypes = new Set(['VECTOR', 'BOOLEAN_OPERATION', 'ELLIPSE', 'LINE', 'POLYGON', 'STAR']);
const phrasing = new Set<HTMLTag>(['span', 'p', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'button']);
const inline = new Set<HTMLTag>(['span', 'button']);
const own = (object: object, key: string) => Object.prototype.hasOwnProperty.call(object, key);
const slug = (value: string, fallback: string) => value.normalize('NFKD').toLowerCase().replace(/[\u0300-\u036f]/g, '')
  .replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40).replace(/-$/g, '') || fallback.toLowerCase().replace(/[^a-z0-9]/g, '') || 'element';

/** Safe proposals, not recovered HTML semantics. Choices remain explicit user input. */
export function createStructurePlan(snapshot: TreeSnapshot, options: ExportOptions): StructurePlan {
  const plan: StructurePlan = { identity: { requestId: snapshot.requestId, rootId: snapshot.rootId,
    revision: snapshot.revision, documentSessionId: snapshot.documentSessionId }, blockClass: typeof options.blockClass === 'string' ? options.blockClass.trim() : '', rootId: snapshot.rootId,
    nodes: [], excludedIds: [], diagnostics: [], blocked: false };
  let sourceValidated = false;
  const warn = (id: string, code: string, message: string, omission?: SourceOmission) => {
    const source = sourceValidated ? snapshot.nodes[id]?.inspector : undefined;
    plan.diagnostics.push({ nodeId: id, code, message,
      ...(source ? { sourceName: source.name, sourceType: source.type } : {}), ...(omission ? { omission } : {}) });
  };
  const block = (id: string, message: string) => { plan.blocked = true; warn(id, 'INVALID_EXPORT', message); };
  if (!parseTreeSnapshot(snapshot)) { block(snapshot.rootId, 'Snapshot is invalid. Inspect subtree again.'); return plan; }
  sourceValidated = true;
  if (!validBlockClass(plan.blockClass)) { block(snapshot.rootId, 'Enter one CSS block class without a dot (letters, digits, underscore or hyphen; start with a letter or underscore).'); return plan; }
  for (const choices of [options.tags, options.elements]) if (choices) for (const id of Object.keys(choices)) {
    if (!own(snapshot.nodes, id)) block(id, 'A choice refers to a node outside this snapshot.');
  }
  const byId = new Map<string, typeof plan.nodes[number]>(), excluded = new Map<string, string>(), used = new Set([plan.blockClass]);
  for (const id of snapshot.sourceOrder) {
    const node = snapshot.nodes[id]!;
    if (node.parentId && excluded.has(node.parentId)) {
      const ancestorId = excluded.get(node.parentId)!;
      excluded.set(id, ancestorId); plan.excludedIds.push(id);
      warn(id, 'ANCESTOR_EXCLUDED', `Descendant omitted because ancestor ${ancestorId} is excluded.`, { reason: 'ancestor-excluded', ancestorId });
      continue;
    }
    const data = node.inspector, parent = node.parentId ? byId.get(node.parentId) : undefined;
    const elementOverride = options.elements && own(options.elements, id) ? options.elements[id] : undefined;
    if (elementOverride !== undefined && !validElementName(elementOverride)) block(id, 'BEM element names use letters/digits and single hyphens, up to 48 characters.');
    const element = elementOverride ?? slug(data?.name ?? '', data?.type ?? 'element');
    let className = id === snapshot.rootId ? plan.blockClass : `${plan.blockClass}__${element}`;
    if (id !== snapshot.rootId) { let suffix = 2; const base = className; while (used.has(className)) className = `${base}-${suffix++}`; used.add(className); }
    let tag: HTMLTag = data?.type === 'TEXT' ? (parent && phrasing.has(parent.tag) ? 'span' : 'p')
      : parent && phrasing.has(parent.tag) ? 'span' : 'div';
    const explicit = options.tags && own(options.tags, id) ? options.tags[id] : undefined;
    if (explicit !== undefined) {
      if (!HTML_TAGS.includes(explicit)) block(id, 'Unsupported HTML tag.'); else tag = explicit;
    }
    if (parent && phrasing.has(parent.tag) && !inline.has(tag)) block(id, `${parent.tag} cannot contain ${tag}; choose a phrasing tag such as span.`);
    // A button anywhere inside another button would be invalid, even through spans.
    if (tag === 'button') {
      let ancestor = parent;
      while (ancestor) { if (ancestor.tag === 'button') { block(id, 'Buttons cannot be nested.'); break; } ancestor = ancestor.parentId ? byId.get(ancestor.parentId) : undefined; }
    }
    const item: typeof plan.nodes[number] = { id, parentId: node.parentId, childIds: [], tag, className };
    const unsupported = !data || !containers.has(data.type) && !['TEXT', 'RECTANGLE'].includes(data.type) || node.branch.status === 'unsupported';
    if (node.visible === false || unsupported || node.branch.status === 'omitted') {
      let omission: SourceOmission;
      if (node.visible === false) { omission = { reason: 'hidden' }; item.placeholder = 'Hidden branch omitted by export policy.'; }
      else if (node.branch.status === 'truncated') { omission = { reason: node.branch.reason }; item.placeholder = `Source properties were not captured (${node.branch.reason}).`; }
      else if (node.branch.status === 'unsupported') { omission = { reason: node.branch.reason === 'unsupported-node-type' ? 'unsupported-type' : 'unsupported-branch', detail: node.branch.reason }; item.placeholder = node.branch.reason === 'mask' ? 'Mask composition is not exported.'
        : node.branch.reason === 'unsupported-node-type' ? (data ? `Source node type ${data.type} is not supported by HTML export.` : 'Source node type is unsupported; type metadata is unavailable.')
        : `Source branch is unsupported (${node.branch.reason}).`; }
      else if (node.branch.status === 'omitted' || !data) { omission = { reason: 'unavailable' }; item.placeholder = 'Source properties or descendants could not be captured.'; }
      else { omission = { reason: 'unsupported-type' }; item.placeholder = `Source node type ${data.type} is not supported by HTML export.`; }
      item.omission = omission;
      item.placeholderKind = data && graphicTypes.has(data.type) && omission.reason === 'unsupported-type' ? 'asset' : 'omitted';
      if (item.placeholderKind === 'asset') item.placeholder = 'Graphic reference for manual implementation/export. No file or format is generated.';
      excluded.set(id, id); plan.excludedIds.push(id);
      warn(id, item.placeholderKind === 'asset' ? 'ASSET_REFERENCE' : 'SOURCE_EXCLUDED', item.placeholder, omission);
    } else if (data.type === 'TEXT') {
      if (node.childIds.length || typeof data.characters !== 'string') block(id, 'Text content is unavailable or contains unsupported children.');
      else if (/[\u0000\ud800-\udfff]/u.test(data.characters.replace(/[\ud800-\udbff][\udc00-\udfff]/g, ''))) block(id, 'Text contains invalid Unicode that HTML cannot preserve.');
      else item.text = data.characters;
    } else if (containers.has(data.type) && !data.layout) warn(id, 'LAYOUT_UNCONFIRMED', 'Manual layout uses natural HTML flow; source positions, overlap and responsive behavior are not inferred.');
    if (!item.placeholder && data?.hasImageFill) {
      item.imageFill = true;
      warn(id, 'ASSET_REFERENCE', 'Visible image fill needs manual implementation/export. No file format, image URL or CSS background positioning is inferred.');
    }
    if (node.branch.status === 'truncated') warn(id, 'PARTIAL_BRANCH', `Branch/properties truncated (${node.branch.reason}); missing content is not generated.`);
    if (data?.warnings.length) warn(id, 'SOURCE_WARNINGS', data.warnings.join(' '));
    const local = node.geometry?.parentLocalTransform;
    if (local && (Math.abs(local[0][0] - 1) > 1e-8 || Math.abs(local[1][1] - 1) > 1e-8 || Math.abs(local[0][1]) > 1e-8 || Math.abs(local[1][0]) > 1e-8)) warn(id, 'TRANSFORM_UNSUPPORTED', 'Rotation, scaling, reflection and skew are not exported.');
    byId.set(id, item); plan.nodes.push(item); if (parent) parent.childIds.push(id);
  }
  for (const diagnostic of snapshot.diagnostics) warn(diagnostic.nodeId, diagnostic.code, diagnostic.message);
  warn(snapshot.rootId, 'DRAFT_ONLY', 'Draft structure and fixed-size CSS. Class names do not prove imported CSS applies; review tags, layout and exclusions.');
  return plan;
}
