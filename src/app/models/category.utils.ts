import { Category, UNCATEGORIZED_ID } from './rules.model';

export interface CategoryTreeNode {
  parent: Category;
  children: Category[];
}

/**
 * Construit un arbre à 2 niveaux (niveau 1 + sous-catégories niveau 2).
 * Les sous-catégories orphelines (parent inexistant) sont promues en niveau 1 par sécurité.
 */
export function buildCategoryTree(categories: Category[]): CategoryTreeNode[] {
  const level1Ids = new Set(categories.filter((c) => !c.parentId).map((c) => c.id));
  const childrenByParent = new Map<string, Category[]>();
  const parents: Category[] = [];

  for (const cat of categories) {
    if (!cat.parentId || !level1Ids.has(cat.parentId)) {
      parents.push(cat);
    } else {
      const list = childrenByParent.get(cat.parentId);
      if (list) {
        list.push(cat);
      } else {
        childrenByParent.set(cat.parentId, [cat]);
      }
    }
  }

  return parents.map((parent) => ({
    parent,
    children: childrenByParent.get(parent.id) ?? [],
  }));
}

/**
 * Retourne la catégorie de niveau 1 correspondant à `categoryId`
 * (elle-même si niveau 1, ou sa parente si niveau 2).
 */
export function getLevel1Category(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): Category | undefined {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return undefined;
  const cat = catMap.get(categoryId);
  if (!cat) return undefined;
  if (cat.parentId) {
    return catMap.get(cat.parentId) ?? cat;
  }
  return cat;
}

/**
 * Retourne le chemin lisible d'une catégorie (ex: "Frais fixes › Abonnements" ou "Divers").
 */
export function getCategoryFullLabel(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = 'Non catégorisé',
): string {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return fallback;
  const cat = catMap.get(categoryId);
  if (!cat) return fallback;
  if (cat.parentId) {
    const parent = catMap.get(cat.parentId);
    if (parent) {
      return `${parent.name} › ${cat.name}`;
    }
  }
  return cat.name;
}

/**
 * Retourne la couleur d'une catégorie (ou celle de sa parente en secours).
 */
export function getCategoryEffectiveColor(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
  fallback = '#94a3b8',
): string {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return fallback;
  const cat = catMap.get(categoryId);
  if (!cat) return fallback;
  if (cat.color) return cat.color;
  if (cat.parentId) {
    return catMap.get(cat.parentId)?.color ?? fallback;
  }
  return fallback;
}

/**
 * Retourne l'ensemble des IDs correspondant à une catégorie et ses éventuelles sous-catégories.
 */
export function getCategoryAndDescendantIds(
  categoryId: string,
  categories: Category[],
): Set<string> {
  const ids = new Set<string>([categoryId]);
  for (const cat of categories) {
    if (cat.parentId === categoryId) {
      ids.add(cat.id);
    }
  }
  return ids;
}

/**
 * Vrai si la catégorie ou sa catégorie parente est marquée comme transfert interne.
 */
export function isInternalTransferCategory(
  categoryId: string | undefined,
  catMap: Map<string, Category>,
): boolean {
  if (!categoryId || categoryId === UNCATEGORIZED_ID) return false;
  const cat = catMap.get(categoryId);
  if (!cat) return false;
  if (cat.isInternalTransfer) return true;
  if (cat.parentId) {
    return Boolean(catMap.get(cat.parentId)?.isInternalTransfer);
  }
  return false;
}
