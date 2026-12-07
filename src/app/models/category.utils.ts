import { Category, UNCATEGORIZED_ID } from './rules.model';

export interface CategoryTreeNode {
  category: Category;
  /** Backward-compatible alias for `category` */
  parent: Category;
  /** Depth in the tree (0 = root, 1 = subcategory, 2 = sub-subcategory, etc.) */
  depth: number;
  children: CategoryTreeNode[];
}

export interface FlatCategoryOption {
  category: Category;
  depth: number;
  hasChildren: boolean;
  /** Indented label suitable for <select> dropdowns */
  indentedLabel: string;
  /** Full hierarchical path (e.g., "Food & Drinks › Restaurants › Fast food") */
  fullLabel: string;
}

/**
 * Builds a recursive category tree of arbitrary depth.
 * Orphan categories (missing parent) or categories in a cycle are promoted to roots for safety.
 */
export function buildCategoryTree(categories: Category[]): CategoryTreeNode[] {
  const byId = new Map<string, Category>();
  for (const cat of categories) {
    byId.set(cat.id, cat);
  }

  // Detect cycles or invalid parents to ensure no category disappears
  const validParentById = new Map<string, string | undefined>();
  for (const cat of categories) {
    let validParent: string | undefined =
      cat.parentId && cat.parentId !== cat.id && byId.has(cat.parentId) ? cat.parentId : undefined;

    if (validParent) {
      const seen = new Set<string>([cat.id]);
      let curr: string | undefined = validParent;
      while (curr) {
        if (seen.has(curr)) {
          validParent = undefined;
          break;
        }
        seen.add(curr);
        const nextCat = byId.get(curr);
        curr =
          nextCat?.parentId && nextCat.parentId !== nextCat.id && byId.has(nextCat.parentId)
            ? nextCat.parentId
            : undefined;
      }
    }

    validParentById.set(cat.id, validParent);
  }

  const childrenByParent = new Map<string, Category[]>();
  const roots: Category[] = [];

  for (const cat of categories) {
    const parentId = validParentById.get(cat.id);
    if (!parentId) {
      roots.push(cat);
    } else {
      const list = childrenByParent.get(parentId);
      if (list) {
        list.push(cat);
      } else {
        childrenByParent.set(parentId, [cat]);
      }
    }
  }

  const buildNode = (cat: Category, depth: number, pathGuard: Set<string>): CategoryTreeNode => {
    const nextGuard = new Set(pathGuard);
    nextGuard.add(cat.id);
    const rawChildren = childrenByParent.get(cat.id) ?? [];
    const childNodes: CategoryTreeNode[] = [];

    for (const child of rawChildren) {
      if (nextGuard.has(child.id)) continue;
      childNodes.push(buildNode(child, depth + 1, nextGuard));
    }

    return {
      category: cat,
      parent: cat,
      depth,
      children: childNodes,
    };
  };

  return roots.map((root) => buildNode(root, 0, new Set()));
}

/**
 * Flattens a category tree in pre-order to populate <select> dropdowns
 * regardless of nesting depth.
 */
export function flattenCategoryTree(nodes: CategoryTreeNode[]): FlatCategoryOption[] {
  const result: FlatCategoryOption[] = [];

  const visit = (node: CategoryTreeNode, ancestors: string[]): void => {
    const chain = [...ancestors, node.category.name];
    const indent =
      node.depth === 0 ? '' : `${'\u00A0\u00A0'.repeat(node.depth)}↳ `;
    result.push({
      category: node.category,
      depth: node.depth,
      hasChildren: node.children.length > 0,
      indentedLabel: `${indent}${node.category.name}`,
      fullLabel: chain.join(' › '),
    });
    for (const child of node.children) {
      visit(child, chain);
    }
  };

  for (const root of nodes) {
    visit(root, []);
  }

  return result;
}

/**
 * Walks up the category parent chain starting from `categoryId` (inclusive),
 * guarded against cycles. Returns `true` from `visitor` to stop early.
 */
function walkCategoryChain(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  visitor: (cat: Category) => boolean | void,
): void {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return;
  let curr = catMap.get(categoryId);
  const visited = new Set<string>();

  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (visitor(curr) === true) return;
    curr = curr.parentId ? catMap.get(curr.parentId) : undefined;
  }
}

/**
 * Returns the root (level-1) category for `categoryId`
 * by walking up the parent chain (cycle-safe).
 */
export function getLevel1Category(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): Category | undefined {
  let root: Category | undefined;
  walkCategoryChain(categoryId, catMap, (cat) => {
    root = cat;
  });
  return root;
}

/**
 * Returns the full path of a category (e.g., "Food & Drinks › Restaurants › Fast food").
 */
export function getCategoryFullLabel(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = 'Uncategorized',
): string {
  const names: string[] = [];
  walkCategoryChain(categoryId, catMap, (cat) => {
    names.unshift(cat.name);
  });
  return names.length > 0 ? names.join(' › ') : fallback;
}

/**
 * Returns a category's color (or the first colored ancestor's color as fallback).
 */
export function getCategoryEffectiveColor(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = '#94a3b8',
): string {
  let found: string | undefined;
  walkCategoryChain(categoryId, catMap, (cat) => {
    if (cat.color) {
      found = cat.color;
      return true;
    }
    return false;
  });
  return found ?? fallback;
}

/**
 * Returns the set of IDs corresponding to a category and ALL of its recursive descendants.
 */
export function getCategoryAndDescendantIds(
  categoryId: string,
  categories: Category[],
): Set<string> {
  const childrenByParent = new Map<string, string[]>();
  for (const cat of categories) {
    if (!cat.parentId) continue;
    const list = childrenByParent.get(cat.parentId);
    if (list) list.push(cat.id);
    else childrenByParent.set(cat.parentId, [cat.id]);
  }

  const ids = new Set<string>([categoryId]);
  const queue: string[] = [categoryId];
  while (queue.length > 0) {
    const current = queue.shift()!;
    const children = childrenByParent.get(current);
    if (!children) continue;
    for (const childId of children) {
      if (!ids.has(childId)) {
        ids.add(childId);
        queue.push(childId);
      }
    }
  }
  return ids;
}

/**
 * Returns the list of ancestor IDs of a category (from direct parent up to root).
 */
export function getCategoryAncestorIds(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): string[] {
  const ancestors: string[] = [];
  walkCategoryChain(categoryId, catMap, (cat) => {
    if (cat.id !== categoryId) {
      ancestors.push(cat.id);
    }
  });
  return ancestors;
}

/**
 * True if the category or any of its ancestors is marked as an internal transfer.
 */
export function isInternalTransferCategory(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): boolean {
  let matched = false;
  walkCategoryChain(categoryId, catMap, (cat) => {
    if (cat.isInternalTransfer) {
      matched = true;
      return true;
    }
    return false;
  });
  return matched;
}
