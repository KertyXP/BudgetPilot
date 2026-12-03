export interface Transaction {
  /** Identifiant unique déterministe (basé sur numéro de séquence Fortis ou hash SHA-256) */
  id: string;
  /** Numéro de séquence bancaire BNP Paribas Fortis si disponible */
  sequenceNumber?: string;
  /** Date d'exécution au format ISO YYYY-MM-DD */
  date: string;
  /** Montant signé (négatif = dépense, positif = revenu) */
  amount: number;
  /** Code devise ISO (ex: EUR) */
  currency: string;
  /** IBAN normalisé du compte bancaire propre (colonne "Numéro de compte" Fortis) */
  accountIban?: string;
  /** IBAN normalisé de la contrepartie (sans espaces, majuscules) */
  counterpartyIban?: string;
  /** Nom de la contrepartie issu de l'extrait bancaire */
  counterpartyName: string;
  /** Communication bancaire explicite (si présente dans le CSV) */
  communication?: string;
  /** Communication / libellé complet de l'opération */
  details: string;
  /** ID de la catégorie résolue ou forcée manuellement (niveau 1 ou niveau 2) */
  categoryId?: string;
  /** Nom propre du commerçant résolu par le moteur de règles */
  merchantName?: string;
  /** Vrai si la catégorie a été forcée manuellement sur cette transaction isolée */
  manualOverride?: boolean;
  /** Vrai si la transaction est marquée comme transaction intercompte par une règle source/destination ou mot-clé */
  ignoredTransfer?: boolean;
  /** ID Google Drive du fichier CSV archivé dans exports_bruts/ d'où provient la transaction */
  sourceFileId?: string;
}

export interface TransactionsFile {
  version: number;
  updatedAt: string;
  transactions: Transaction[];
}

/**
 * Trie les transactions de manière déterministe par date décroissante (tous comptes/CSV fusionnés),
 * puis par numéro de séquence décroissant et ID.
 */
export function compareTransactionsByDateDesc(a: Transaction, b: Transaction): number {
  const byDate = b.date.localeCompare(a.date);
  if (byDate !== 0) return byDate;

  const bySeq = (b.sequenceNumber ?? '').localeCompare(a.sequenceNumber ?? '');
  if (bySeq !== 0) return bySeq;

  return a.id.localeCompare(b.id);
}
