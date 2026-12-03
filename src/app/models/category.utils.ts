import { Category, UNCATEGORIZED_ID } from './rules.model';

export interface CategoryTreeNode {
  category: Category;
  /** Alias rétro-compatible vers `category` */
  parent: Category;
  /** Profondeur dans l'arbre (0 = racine, 1 = sous-catégorie, 2 = sous-sous-catégorie, etc.) */
  depth: number;
  children: CategoryTreeNode[];
}

export interface FlatCategoryOption {
  category: Category;
  depth: number;
  hasChildren: boolean;
  /** Libellé indenté adapté aux menus déroulants <select> */
  indentedLabel: string;
  /** Chemin hiérarchique complet (ex : "Alimentation › Restaurants › Fast-food") */
  fullLabel: string;
}

/**
 * Construit un arbre récursif de catégories à profondeur arbitraire.
 * Les catégories orphelines (parent inexistant) ou prises dans un cycle sont promues en racines par sécurité.
 */
export function buildCategoryTree(categories: Category[]): CategoryTreeNode[] {
  const byId = new Map<string, Category>();
  for (const cat of categories) {
    byId.set(cat.id, cat);
  }

  // Détecte les cycles ou parents invalides pour garantir qu'aucune catégorie ne disparaisse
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
 * Aplatit un arbre de catégories en ordre préfixe pour alimenter les menus déroulants <select>
 * quel que soit le nombre de niveaux d'imbrication.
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
 * Retourne la catégorie racine (niveau 1) correspondant à `categoryId`
 * en remontant toute la chaîne des parents (protégé contre les cycles).
 */
export function getLevel1Category(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): Category | undefined {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return undefined;
  let curr = catMap.get(categoryId);
  if (!curr) return undefined;

  const visited = new Set<string>([curr.id]);
  while (curr.parentId) {
    const parent = catMap.get(curr.parentId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    curr = parent;
  }
  return curr;
}

/**
 * Retourne le chemin complet d'une catégorie (ex: "Alimentation › Restaurants › Fast-food").
 */
export function getCategoryFullLabel(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = 'Non catégorisé',
): string {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return fallback;
  let curr = catMap.get(categoryId);
  if (!curr) return fallback;

  const names: string[] = [curr.name];
  const visited = new Set<string>([curr.id]);
  while (curr.parentId) {
    const parent = catMap.get(curr.parentId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    names.unshift(parent.name);
    curr = parent;
  }

  return names.join(' › ');
}

/**
 * Retourne la couleur d'une catégorie (ou celle de son premier ancêtre coloré en secours).
 */
export function getCategoryEffectiveColor(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = '#94a3b8',
): string {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return fallback;
  let curr = catMap.get(categoryId);
  const visited = new Set<string>();

  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (curr.color) return curr.color;
    curr = curr.parentId ? catMap.get(curr.parentId) : undefined;
  }
  return fallback;
}

/**
 * Retourne l'ensemble des IDs correspondant à une catégorie et TOUS ses descendants récursifs.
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
 * Retourne la liste des IDs ancêtres d'une catégorie (du parent direct jusqu'à la racine).
 */
export function getCategoryAncestorIds(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): string[] {
  if (!categoryId) return [];
  const ancestors: string[] = [];
  const visited = new Set<string>([categoryId]);
  let curr = catMap.get(categoryId);

  while (curr?.parentId) {
    const parent = catMap.get(curr.parentId);
    if (!parent || visited.has(parent.id)) break;
    visited.add(parent.id);
    ancestors.push(parent.id);
    curr = parent;
  }
  return ancestors;
}

/**
 * Vrai si la catégorie ou l'un de ses ancêtres est marqué comme transfert interne.
 */
export function isInternalTransferCategory(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): boolean {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return false;
  let curr = catMap.get(categoryId);
  const visited = new Set<string>();

  while (curr && !visited.has(curr.id)) {
    visited.add(curr.id);
    if (curr.isInternalTransfer) return true;
    curr = curr.parentId ? catMap.get(curr.parentId) : undefined;
  }
  return false;
}
