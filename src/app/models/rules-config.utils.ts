import { getCategoryAndDescendantIds } from './category.utils';
import {
  Category,
  CategoryUpsertPayload,
  IbanGroup,
  RulesConfig,
  createDefaultRulesConfig,
} from './rules.model';
import { generateShortId, normalizeIban, slugify } from './text.utils';

export interface NormalizeRulesOptions {
  /** Fallback rules used to preserve tags/mappings if absent from an imported JSON file */
  preserveTagsFrom?: RulesConfig;
  /** When true, throws if `raw.categories` is not an array */
  requireCategories?: boolean;
}

/**
 * Validates and normalizes a raw `RulesConfig` object loaded from Google Drive or a JSON backup.
 */
export function normalizeRulesConfig(
  raw: Partial<RulesConfig> | null | undefined,
  options?: NormalizeRulesOptions,
): RulesConfig {
  const fallback = createDefaultRulesConfig();
  if (!raw || typeof raw !== 'object') {
    if (options?.requireCategories) {
      throw new Error('The JSON file must contain a "categories" array.');
    }
    return fallback;
  }

  if (options?.requireCategories && !Array.isArray(raw.categories)) {
    throw new Error('The JSON file must contain a "categories" array.');
  }

  const categories =
    Array.isArray(raw.categories) && (options?.requireCategories || raw.categories.length > 0)
      ? raw.categories.map((c) => ({
          ...c,
          color: c.color || '#94a3b8',
        }))
      : fallback.categories;

  const ibanGroups: IbanGroup[] = Array.isArray(raw.ibanGroups)
    ? raw.ibanGroups
        .filter((g) => Boolean(g?.id && g?.name?.trim()))
        .map((g) => {
          const uniqueIbans = Array.from(
            new Set(
              (Array.isArray(g.ibans) ? g.ibans : [])
                .map((iban) => (typeof iban === 'string' ? normalizeIban(iban) : ''))
                .filter(Boolean),
            ),
          );
          return {
            id: g.id,
            name: g.name.trim(),
            ibans: uniqueIbans,
          };
        })
        .filter((g) => g.ibans.length > 0)
    : [];

  const tagFallback = options?.preserveTagsFrom;
  const fileTags = Array.isArray(raw.fileTags)
    ? raw.fileTags
        .filter((t) => Boolean(t?.id && t?.name))
        .map((t) => ({
          id: t.id,
          name: t.name,
          color: t.color || '#6366f1',
        }))
    : [...(tagFallback?.fileTags ?? [])];

  const importedFileTags =
    raw.importedFileTags && typeof raw.importedFileTags === 'object'
      ? { ...raw.importedFileTags }
      : { ...(tagFallback?.importedFileTags ?? {}) };

  const accountFileTags =
    raw.accountFileTags && typeof raw.accountFileTags === 'object'
      ? { ...raw.accountFileTags }
      : { ...(tagFallback?.accountFileTags ?? {}) };

  return {
    categories,
    ibanRules: raw.ibanRules && typeof raw.ibanRules === 'object' ? { ...raw.ibanRules } : {},
    keywordRules: Array.isArray(raw.keywordRules) ? [...raw.keywordRules] : [],
    ignoredTransferRules: Array.isArray(raw.ignoredTransferRules)
      ? [...raw.ignoredTransferRules]
      : [],
    ibanGroups,
    fileTags,
    importedFileTags,
    accountFileTags,
  };
}

/**
 * Indexes IBAN groups by normalized IBAN for O(1) lookups.
 */
export function buildIbanGroupMap(ibanGroups: readonly IbanGroup[] | undefined): Map<string, IbanGroup> {
  const map = new Map<string, IbanGroup>();
  if (!ibanGroups) return map;
  for (const grp of ibanGroups) {
    for (const raw of grp.ibans) {
      const norm = normalizeIban(raw);
      if (norm) map.set(norm, grp);
    }
  }
  return map;
}

/**
 * Pure helper that inserts or updates a category in a `RulesConfig`,
 * preventing parent cycles and generating a unique slug ID on creation.
 */
export function upsertCategoryInConfig(
  current: RulesConfig,
  payload: CategoryUpsertPayload,
  idGenerator: (prefix?: string) => string = generateShortId,
): RulesConfig {
  const name = payload.name.trim();
  const parentId = payload.parentId?.trim() || undefined;
  let updatedCategories: Category[];

  if (payload.editingCategoryId) {
    const forbiddenParents = getCategoryAndDescendantIds(
      payload.editingCategoryId,
      current.categories,
    );
    updatedCategories = current.categories.map((c) => {
      if (c.id !== payload.editingCategoryId) return c;
      const next: Category = {
        ...c,
        name,
        color: payload.color,
        isInternalTransfer: payload.isInternalTransfer,
      };
      if (parentId && !forbiddenParents.has(parentId)) {
        next.parentId = parentId;
      } else {
        delete next.parentId;
      }
      return next;
    });
  } else {
    const prefix = parentId ? `${parentId}-` : '';
    const slugBase = slugify(name) || idGenerator('cat');
    const slug = `${prefix}${slugBase}`;
    const uniqueId = current.categories.some((c) => c.id === slug)
      ? `${slug}-${Date.now().toString(36).slice(-4)}`
      : slug;

    const created: Category = {
      id: uniqueId,
      name,
      color: payload.color,
      isInternalTransfer: payload.isInternalTransfer,
    };
    if (parentId) {
      created.parentId = parentId;
    }
    updatedCategories = [...current.categories, created];
  }

  return {
    ...current,
    categories: updatedCategories,
  };
}

/**
 * Pure helper that removes a category, all of its recursive descendants,
 * and any IBAN / keyword rules pointing to the removed category IDs.
 */
export function deleteCategoryFromConfig(
  current: RulesConfig,
  categoryId: string,
): { updatedRules: RulesConfig; removedIds: Set<string> } {
  const removedIds = getCategoryAndDescendantIds(categoryId, current.categories);
  const updatedIbanRules = { ...current.ibanRules };
  for (const [iban, target] of Object.entries(updatedIbanRules)) {
    if (removedIds.has(target.categoryId)) {
      delete updatedIbanRules[iban];
    }
  }

  return {
    removedIds,
    updatedRules: {
      ...current,
      categories: current.categories.filter((c) => !removedIds.has(c.id)),
      ibanRules: updatedIbanRules,
      keywordRules: current.keywordRules.filter((r) => !removedIds.has(r.categoryId)),
    },
  };
}
