export interface NamedColoredEntity {
  id: string;
  name: string;
  color: string;
}

export interface Category extends NamedColoredEntity {
  /** Parent level-1 category ID (absent = level-1 category) */
  parentId?: string;
  icon?: string;
  isInternalTransfer?: boolean;
}

export interface CategoryUpsertPayload {
  editingCategoryId: string | null;
  name: string;
  parentId?: string;
  color: string;
  isInternalTransfer: boolean;
}

export interface CategorizationRuleTarget {
  merchant: string;
  categoryId: string;
}

export type IbanRuleTarget = CategorizationRuleTarget;

export interface KeywordRule extends CategorizationRuleTarget {
  id: string;
  pattern: string;
  isRegex: boolean;
}

export interface IgnoredTransferRule {
  id: string;
  /** Optional descriptive label (e.g., "Transfer to savings account") */
  label?: string;
  /** Source account IBAN or name (empty = any source) */
  source?: string;
  /** Destination account IBAN or name (empty = any destination) */
  destination?: string;
  /** If true, also detects inter-account transfers in the reverse direction (destination → source) */
  bidirectional?: boolean;
  /** Optional keyword or regex to identify inter-account transactions without IBAN */
  keyword?: string;
  /** Indicates whether `keyword` should be interpreted as a regular expression */
  isRegex?: boolean;
  /** Allows temporarily enabling or disabling the rule (default: true) */
  enabled?: boolean;
}

/** Semantic alias for an inter-account transaction rule (JSON compatibility preserved on `ignoredTransferRules`) */
export type InterAccountRule = IgnoredTransferRule;

export type FileTag = NamedColoredEntity;

export interface IbanGroup {
  id: string;
  /** Consolidated merchant / group name (e.g., "Pizzeria Mario") */
  name: string;
  /** List of normalized IBANs (uppercase, no spaces) belonging to this group */
  ibans: string[];
}

export interface RulesConfig {
  categories: Category[];
  ibanRules: Record<string, IbanRuleTarget>;
  keywordRules: KeywordRule[];
  ignoredTransferRules: IgnoredTransferRule[];
  /** IBAN groups allowing consolidation of multiple IBANs under a single merchant/entity */
  ibanGroups?: IbanGroup[];
  /** Custom tags (name + color) to categorize imported CSV files */
  fileTags?: FileTag[];
  /** Drive fileId -> FileTag.id mapping for archives in raw_exports/ */
  importedFileTags?: Record<string, string>;
  /** Normalized own IBAN -> FileTag.id mapping (allows showing tags on previously imported transactions) */
  accountFileTags?: Record<string, string>;
}

export const UNCATEGORIZED_ID = 'uncategorized';

export const CATEGORY_COLOR_PALETTE: string[] = [
  '#3b82f6', // Blue
  '#1d4ed8', // Dark Blue
  '#6366f1', // Indigo
  '#8b5cf6', // Violet
  '#ec4899', // Pink
  '#ef4444', // Red
  '#f97316', // Orange
  '#f59e0b', // Amber
  '#eab308', // Yellow
  '#10b981', // Emerald
  '#14b8a6', // Teal
  '#06b6d4', // Cyan
  '#0ea5e9', // Sky Blue
  '#84cc16', // Lime Green
  '#64748b', // Slate
  '#78716c', // Stone
];

/**
 * Default 2-level category hierarchy inspired by BNP Paribas Fortis.
 * - Level 1: main categories (`parentId` omitted)
 * - Level 2: subcategories (`parentId` pointing to a level-1 ID)
 */
export const DEFAULT_CATEGORIES: Category[] = [
  // --- Level 1: Fixed Expenses ---
  { id: 'frais-fixes', name: 'Fixed Expenses', color: '#3b82f6', icon: 'home' },
  {
    id: 'frais-fixes-credit-habitation',
    name: 'Mortgage & Housing',
    color: '#1d4ed8',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-abonnements',
    name: 'Subscriptions',
    color: '#6366f1',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-assurances',
    name: 'Insurance',
    color: '#0284c7',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-energie-eau',
    name: 'Energy & Water',
    color: '#0ea5e9',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-autre',
    name: 'Other',
    color: '#60a5fa',
    parentId: 'frais-fixes',
  },

  // --- Level 1: Food & Drinks ---
  { id: 'alimentation-boissons', name: 'Food & Drinks', color: '#f59e0b', icon: 'shopping-cart' },
  {
    id: 'alimentation-courses',
    name: 'Groceries',
    color: '#d97706',
    parentId: 'alimentation-boissons',
  },
  {
    id: 'alimentation-cafe-snack',
    name: 'Coffee & Snacks',
    color: '#f97316',
    parentId: 'alimentation-boissons',
  },
  {
    id: 'alimentation-restaurants',
    name: 'Restaurants',
    color: '#fb923c',
    parentId: 'alimentation-boissons',
  },

  // --- Level 1: Transport ---
  { id: 'transports', name: 'Transport', color: '#06b6d4', icon: 'car' },
  {
    id: 'transports-carburant',
    name: 'Fuel & Charging',
    color: '#0891b2',
    parentId: 'transports',
  },
  {
    id: 'transports-commun',
    name: 'Public Transit',
    color: '#22d3ee',
    parentId: 'transports',
  },
  {
    id: 'transports-entretien',
    name: 'Maintenance & Parking',
    color: '#0e7490',
    parentId: 'transports',
  },

  // --- Level 1: Health ---
  { id: 'sante', name: 'Health', color: '#ef4444', icon: 'heart' },
  {
    id: 'sante-soins',
    name: 'Doctor & Care',
    color: '#dc2626',
    parentId: 'sante',
  },
  {
    id: 'sante-pharmacie',
    name: 'Pharmacy',
    color: '#f87171',
    parentId: 'sante',
  },

  // --- Level 1: Leisure & Shopping ---
  { id: 'loisirs-shopping', name: 'Leisure & Shopping', color: '#ec4899', icon: 'bag' },
  {
    id: 'loisirs-shopping-achats',
    name: 'Shopping',
    color: '#db2777',
    parentId: 'loisirs-shopping',
  },
  {
    id: 'loisirs-sorties',
    name: 'Entertainment & Outings',
    color: '#a855f7',
    parentId: 'loisirs-shopping',
  },
  {
    id: 'loisirs-voyages',
    name: 'Travel',
    color: '#c084fc',
    parentId: 'loisirs-shopping',
  },

  // --- Level 1: Income ---
  { id: 'revenus', name: 'Income', color: '#10b981', icon: 'wallet' },
  {
    id: 'revenus-salaire',
    name: 'Salary',
    color: '#059669',
    parentId: 'revenus',
  },
  {
    id: 'revenus-remboursements',
    name: 'Reimbursements & Benefits',
    color: '#34d399',
    parentId: 'revenus',
  },
  {
    id: 'revenus-autres',
    name: 'Other Income',
    color: '#6ee7b7',
    parentId: 'revenus',
  },

  // --- Level 1: Savings & Investments ---
  { id: 'epargne', name: 'Savings & Investments', color: '#8b5cf6', icon: 'piggy-bank' },

  // --- Level 1: Miscellaneous ---
  { id: 'divers', name: 'Miscellaneous', color: '#78716c', icon: 'tag' },
];

export function createDefaultRulesConfig(): RulesConfig {
  return {
    categories: DEFAULT_CATEGORIES.map((c) => ({ ...c })),
    ibanRules: {},
    keywordRules: [],
    ignoredTransferRules: [],
    ibanGroups: [],
    fileTags: [],
    importedFileTags: {},
    accountFileTags: {},
  };
}
