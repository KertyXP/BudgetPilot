import {
  BatchRuleEntry,
  normalizeIban,
  normalizeSearchText,
} from '../../core/services/categorization-engine.service';
import {
  Category,
  CategoryTreeNode,
  FileTag,
  IbanGroup,
  IgnoredTransferRule,
  Transaction,
  UNCATEGORIZED_ID,
  formatIsoDateFr,
} from '../../models';

export const INTERACCOUNT_CATEGORY_ID = 'interaccount';

export type ViewMode = 'list' | 'grouped';
export type SortMode = 'date_desc' | 'amount_desc' | 'name_asc';
export type RuleBuilderMode = 'batch' | 'single_keyword';
export type RuleTargetAction = 'categorize' | 'interaccount';
export type IbanGroupModalMode = 'existing' | 'new';

export interface SelectedIbanPreview {
  iban: string;
  label: string;
  txCount: number;
  currentGroup: IbanGroup | null;
}

export interface CategoryTreeStatNode {
  category: Category;
  depth: number;
  count: number;
  net: number;
  absTotal: number;
  children: CategoryTreeStatNode[];
}

export interface AccountSummaryPill {
  key: string;
  label: string;
  color: string;
  count: number;
}

export interface TransactionAdvancedFilters {
  accountIban: string;
  fileTag: string;
  minAmount: string | number | null;
  maxAmount: string | number | null;
  dateFrom: string | null;
  dateTo: string | null;
}

export interface TransactionSummary {
  inflows: number;
  outflows: number;
  net: number;
}

export interface SelectionSummary {
  ibanCount: number;
  noIbanCount: number;
  estimatedRuleCount: number;
  totalSigned: number;
}

export interface RowCheckboxClickEvent {
  txId: string;
  rowIndex: number;
  shiftKey: boolean;
}

export interface InlineCategoryOverrideEvent {
  txId: string;
  categoryId: string;
}

export interface CategoryFormSubmitEvent {
  editingCategoryId: string | null;
  name: string;
  parentId?: string;
  color: string;
  isInternalTransfer: boolean;
}

export interface IbanGroupSubmitEvent {
  ibans: string[];
  groupId?: string;
  newGroupName?: string;
  processedTxIds: string[];
}

export interface RuleModalCategorizeEvent {
  entries: BatchRuleEntry[];
  clearManualOverrideIds?: string[];
  processedTxIds: string[];
}

export interface RuleModalInterAccountEvent {
  rules: Omit<IgnoredTransferRule, 'id'>[];
  processedTxIds: string[];
}

export function formatIbanShort(iban: string): string {
  const norm = normalizeIban(iban);
  return norm.replace(/(.{4})(?=.)/g, '$1 ');
}

export function toggleSetItem<T>(current: Set<T>, item: T): Set<T> {
  const next = new Set(current);
  if (next.has(item)) next.delete(item);
  else next.add(item);
  return next;
}

export function parseOptionalNumber(val: string | number | null): number | null {
  if (val === null || val === '') return null;
  const n = Number(val);
  return Number.isFinite(n) ? n : null;
}

export function isValidRegex(pattern: string): boolean {
  try {
    new RegExp(pattern, 'i');
    return true;
  } catch {
    return false;
  }
}

export function buildIbanGroupMap(ibanGroups: IbanGroup[]): Map<string, IbanGroup> {
  const map = new Map<string, IbanGroup>();
  for (const grp of ibanGroups) {
    for (const iban of grp.ibans) {
      const norm = normalizeIban(iban);
      if (norm) map.set(norm, grp);
    }
  }
  return map;
}

export function collectExpandableCategoryIds(nodes: CategoryTreeStatNode[]): string[] {
  const ids: string[] = [];
  const visit = (list: CategoryTreeStatNode[]) => {
    for (const node of list) {
      if (node.children.length > 0) {
        ids.push(node.category.id);
        visit(node.children);
      }
    }
  };
  visit(nodes);
  return ids;
}

export function countActiveAdvancedFilters(filters: TransactionAdvancedFilters): number {
  let count = 0;
  if (filters.accountIban !== 'all') count++;
  if (filters.fileTag !== 'all') count++;
  if (parseOptionalNumber(filters.minAmount) !== null) count++;
  if (parseOptionalNumber(filters.maxAmount) !== null) count++;
  if (filters.dateFrom) count++;
  if (filters.dateTo) count++;
  return count;
}

export function buildAccountSummaryPills(
  transactions: Transaction[],
  fileTagByTxId: Map<string, FileTag>,
): AccountSummaryPill[] {
  const map = new Map<string, AccountSummaryPill>();
  for (const tx of transactions) {
    const iban = tx.accountIban?.trim() || '__missing__';
    const tag = fileTagByTxId.get(tx.id);
    const prev = map.get(iban);
    if (prev) {
      prev.count++;
    } else {
      map.set(iban, {
        key: iban,
        label:
          iban === '__missing__'
            ? 'Compte non renseigné'
            : tag
              ? `${tag.name} (${iban.slice(-4)})`
              : iban,
        color: tag?.color ?? (iban === '__missing__' ? '#f59e0b' : '#6366f1'),
        count: 1,
      });
    }
  }
  return Array.from(map.values()).sort((a, b) => b.count - a.count);
}

export function buildCategoryTreeStats(
  transactions: Transaction[],
  categoryTree: CategoryTreeNode[],
): CategoryTreeStatNode[] {
  const countsById = new Map<string, { count: number; net: number; absTotal: number }>();

  for (const tx of transactions) {
    if (tx.ignoredTransfer) continue;
    const cid = tx.categoryId;
    if (!cid || cid === UNCATEGORIZED_ID) continue;
    const entry = countsById.get(cid);
    if (entry) {
      entry.count++;
      entry.net += tx.amount;
      entry.absTotal += Math.abs(tx.amount);
    } else {
      countsById.set(cid, { count: 1, net: tx.amount, absTotal: Math.abs(tx.amount) });
    }
  }

  const buildStats = (node: CategoryTreeNode): CategoryTreeStatNode => {
    const direct = countsById.get(node.category.id) ?? { count: 0, net: 0, absTotal: 0 };
    const children = node.children.map((child) => buildStats(child));
    return {
      category: node.category,
      depth: node.depth,
      count: direct.count + children.reduce((sum, c) => sum + c.count, 0),
      net: direct.net + children.reduce((sum, c) => sum + c.net, 0),
      absTotal: direct.absTotal + children.reduce((sum, c) => sum + c.absTotal, 0),
      children,
    };
  };

  return categoryTree.map((root) => buildStats(root));
}

export function matchesTransactionSearch(
  tx: Transaction,
  normQuery: string,
  fileTag: FileTag | undefined,
  ibanGroup: IbanGroup | undefined,
): boolean {
  const hay = normalizeSearchText(
    [
      tx.merchantName ?? '',
      ibanGroup?.name ?? '',
      tx.counterpartyName ?? '',
      tx.communication ?? '',
      tx.details ?? '',
      tx.counterpartyIban ?? '',
      normalizeIban(tx.counterpartyIban),
      tx.accountIban ?? '',
      normalizeIban(tx.accountIban),
      tx.sequenceNumber ?? '',
      fileTag?.name ?? '',
      tx.date,
      formatIsoDateFr(tx.date),
    ].join(' '),
  );
  return hay.includes(normQuery);
}
