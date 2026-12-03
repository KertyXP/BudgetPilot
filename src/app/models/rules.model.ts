export interface Category {
  id: string;
  name: string;
  color: string;
  /** ID de la catégorie de niveau 1 parente (absent = catégorie de niveau 1) */
  parentId?: string;
  icon?: string;
  isInternalTransfer?: boolean;
}

export interface IbanRuleTarget {
  merchant: string;
  categoryId: string;
}

export interface KeywordRule {
  id: string;
  pattern: string;
  isRegex: boolean;
  merchant: string;
  categoryId: string;
}

export interface IgnoredTransferRule {
  id: string;
  /** Libellé descriptif optionnel (ex: "Virement vers compte épargne") */
  label?: string;
  /** IBAN ou nom du compte source (vide = n'importe quelle source) */
  source?: string;
  /** IBAN ou nom du compte destination (vide = n'importe quelle destination) */
  destination?: string;
  /** Si vrai, détecte aussi les transferts intercompte dans le sens inverse (destination → source) */
  bidirectional?: boolean;
  /** Mot-clé ou regex optionnel permettant d'identifier des opérations intercompte sans IBAN */
  keyword?: string;
  /** Indique si `keyword` doit être interprété comme une expression régulière */
  isRegex?: boolean;
  /** Permet d'activer ou désactiver temporairement la règle (défaut : true) */
  enabled?: boolean;
}

/** Alias sémantique pour une règle de transaction intercompte (compatibilité JSON conservée sur `ignoredTransferRules`) */
export type InterAccountRule = IgnoredTransferRule;

export interface FileTag {
  id: string;
  name: string;
  color: string;
}

export interface IbanGroup {
  id: string;
  /** Nom consolidé du commerçant / groupe (ex: "Pizzeria Mario") */
  name: string;
  /** Liste des IBAN normalisés (majuscules, sans espaces) appartenant à ce groupe */
  ibans: string[];
}

export interface RulesConfig {
  categories: Category[];
  ibanRules: Record<string, IbanRuleTarget>;
  keywordRules: KeywordRule[];
  ignoredTransferRules: IgnoredTransferRule[];
  /** Groupes d'IBAN permettant de consolider plusieurs IBAN sous un même commerçant/entité */
  ibanGroups?: IbanGroup[];
  /** Tags personnalisés (nom + couleur) pour catégoriser les fichiers CSV importés */
  fileTags?: FileTag[];
  /** Association Drive fileId -> FileTag.id pour les archives dans exports_bruts/ */
  importedFileTags?: Record<string, string>;
  /** Association IBAN propre normalisé -> FileTag.id (permet d'afficher le tag sur les transactions déjà importées) */
  accountFileTags?: Record<string, string>;
}

export const UNCATEGORIZED_ID = 'uncategorized';

export const CATEGORY_COLOR_PALETTE: string[] = [
  '#3b82f6', // Bleu
  '#1d4ed8', // Bleu foncé
  '#6366f1', // Indigo
  '#8b5cf6', // Violet
  '#ec4899', // Rose
  '#ef4444', // Rouge
  '#f97316', // Orange
  '#f59e0b', // Ambre
  '#eab308', // Jaune
  '#10b981', // Émeraude
  '#14b8a6', // Sarcelle
  '#06b6d4', // Cyan
  '#0ea5e9', // Bleu ciel
  '#84cc16', // Vert lime
  '#64748b', // Ardoise
  '#78716c', // Pierre
];

/**
 * Arborescence par défaut à 2 niveaux inspirée de BNP Paribas Fortis.
 * - Niveau 1 : catégories principales (`parentId` absent)
 * - Niveau 2 : sous-catégories (`parentId` vers un ID de niveau 1)
 */
export const DEFAULT_CATEGORIES: Category[] = [
  // --- Niveau 1 : Frais fixes ---
  { id: 'frais-fixes', name: 'Frais fixes', color: '#3b82f6', icon: 'home' },
  {
    id: 'frais-fixes-credit-habitation',
    name: 'Crédit habitation',
    color: '#1d4ed8',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-abonnements',
    name: 'Abonnements',
    color: '#6366f1',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-assurances',
    name: 'Assurances',
    color: '#0284c7',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-energie-eau',
    name: 'Énergie et eau',
    color: '#0ea5e9',
    parentId: 'frais-fixes',
  },
  {
    id: 'frais-fixes-autre',
    name: 'Autre',
    color: '#60a5fa',
    parentId: 'frais-fixes',
  },

  // --- Niveau 1 : Alimentation et boissons ---
  { id: 'alimentation-boissons', name: 'Alimentation et boissons', color: '#f59e0b', icon: 'shopping-cart' },
  {
    id: 'alimentation-courses',
    name: 'Courses',
    color: '#d97706',
    parentId: 'alimentation-boissons',
  },
  {
    id: 'alimentation-cafe-snack',
    name: 'Café & snack',
    color: '#f97316',
    parentId: 'alimentation-boissons',
  },
  {
    id: 'alimentation-restaurants',
    name: 'Restaurants',
    color: '#fb923c',
    parentId: 'alimentation-boissons',
  },

  // --- Niveau 1 : Transports ---
  { id: 'transports', name: 'Transports', color: '#06b6d4', icon: 'car' },
  {
    id: 'transports-carburant',
    name: 'Carburant & recharge',
    color: '#0891b2',
    parentId: 'transports',
  },
  {
    id: 'transports-commun',
    name: 'Transports en commun',
    color: '#22d3ee',
    parentId: 'transports',
  },
  {
    id: 'transports-entretien',
    name: 'Entretien & parking',
    color: '#0e7490',
    parentId: 'transports',
  },

  // --- Niveau 1 : Santé ---
  { id: 'sante', name: 'Santé', color: '#ef4444', icon: 'heart' },
  {
    id: 'sante-soins',
    name: 'Médecin & soins',
    color: '#dc2626',
    parentId: 'sante',
  },
  {
    id: 'sante-pharmacie',
    name: 'Pharmacie',
    color: '#f87171',
    parentId: 'sante',
  },

  // --- Niveau 1 : Loisirs & shopping ---
  { id: 'loisirs-shopping', name: 'Loisirs & shopping', color: '#ec4899', icon: 'bag' },
  {
    id: 'loisirs-shopping-achats',
    name: 'Shopping',
    color: '#db2777',
    parentId: 'loisirs-shopping',
  },
  {
    id: 'loisirs-sorties',
    name: 'Loisirs & sorties',
    color: '#a855f7',
    parentId: 'loisirs-shopping',
  },
  {
    id: 'loisirs-voyages',
    name: 'Voyages',
    color: '#c084fc',
    parentId: 'loisirs-shopping',
  },

  // --- Niveau 1 : Revenus ---
  { id: 'revenus', name: 'Revenus', color: '#10b981', icon: 'wallet' },
  {
    id: 'revenus-salaire',
    name: 'Salaire',
    color: '#059669',
    parentId: 'revenus',
  },
  {
    id: 'revenus-remboursements',
    name: 'Remboursements & aides',
    color: '#34d399',
    parentId: 'revenus',
  },
  {
    id: 'revenus-autres',
    name: 'Autres revenus',
    color: '#6ee7b7',
    parentId: 'revenus',
  },

  // --- Niveau 1 : Épargne & placements ---
  { id: 'epargne', name: 'Épargne & placements', color: '#8b5cf6', icon: 'piggy-bank' },

  // --- Niveau 1 : Divers ---
  { id: 'divers', name: 'Divers', color: '#78716c', icon: 'tag' },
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
