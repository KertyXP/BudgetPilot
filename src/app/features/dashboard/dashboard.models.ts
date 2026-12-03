import type { ChartDataset } from 'chart.js';
import {
  Category,
  FileTag,
  Transaction,
  UNCATEGORIZED_ID,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  getLevel1Category,
} from '../../models';

export const FR_MONTHS_LONG = [
  'Janvier',
  'Février',
  'Mars',
  'Avril',
  'Mai',
  'Juin',
  'Juillet',
  'Août',
  'Septembre',
  'Octobre',
  'Novembre',
  'Décembre',
];

export const FR_MONTHS_SHORT = [
  'janv.',
  'févr.',
  'mars',
  'avr.',
  'mai',
  'juin',
  'juil.',
  'août',
  'sept.',
  'oct.',
  'nov.',
  'déc.',
];

export type PeriodMode = 'month' | 'quarter' | 'year' | 'last12m_avg' | 'all' | 'custom';
export type DashboardTab = 'expenses' | 'income' | 'interaccount';
export type DashboardAccent = 'indigo' | 'emerald' | 'sky';

export interface RollingYearWindow {
  from: string;
  to: string;
  monthsDivisor: number;
}

export interface CategorySlice {
  categoryId: string;
  name: string;
  color: string;
  total: number;
  count: number;
  sharePct: number;
}

export interface InterAccountSlice {
  key: string;
  name: string;
  color: string;
  totalVolume: number;
  inflows: number;
  outflows: number;
  net: number;
  count: number;
  sharePct: number;
}

export interface DonutSliceItem {
  id: string;
  name: string;
  color: string;
  value: number;
  count: number;
  sharePct: number;
}

export interface TopMerchant {
  name: string;
  total: number;
  count: number;
  sharePct: number;
  ibanGroupCount?: number;
}

export interface AccountFlowSummary {
  key: string;
  label: string;
  color: string;
  income: number;
  expenses: number;
  count: number;
}

export interface DashboardKpiCard {
  id: string;
  label: string;
  value: number | null;
  format: 'currency' | 'percent' | 'integer';
  digitsInfo?: string;
  prefix?: string;
  valueClass: string;
  secondaryText?: string;
  secondaryCurrency?: { label: string; prefix?: string; amount: number };
  link?: {
    label: string;
    routerLink: string;
    queryParams?: Record<string, string>;
    colorClass: string;
  };
}

export function formatYearMonthShort(ym: string): string {
  const [yStr, mStr] = ym.split('-');
  const m = Number(mStr);
  if (Number.isFinite(m) && m >= 1 && m <= 12) {
    return `${FR_MONTHS_SHORT[m - 1]} ${yStr}`;
  }
  return ym;
}

export function shiftYearMonth(
  ym: string,
  delta: number,
): { year: number; month: number; ym: string } | null {
  const [yStr, mStr] = ym.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  if (!Number.isFinite(y) || !Number.isFinite(m)) return null;
  const shifted = new Date(Date.UTC(y, m - 1 + delta, 1));
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  return { year, month, ym: `${year}-${String(month).padStart(2, '0')}` };
}

function computeSpanMonthsDivisor(earliestIso: string, endIso: string): number {
  const startYear = Number(earliestIso.slice(0, 4));
  const startMonth = Number(earliestIso.slice(5, 7));
  const endYear = Number(endIso.slice(0, 4));
  const endMonth = Number(endIso.slice(5, 7));
  const spanMonths = (endYear - startYear) * 12 + (endMonth - startMonth) + 1;
  return Math.min(12, Math.max(1, spanMonths));
}

function computeRollingYearStart(endIso: string): string {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(endIso);
  if (!m) return endIso;
  const year = Number(m[1]);
  const month = Number(m[2]);
  const day = Number(m[3]);
  const lastDayPrevYearMonth = new Date(Date.UTC(year - 1, month, 0)).getUTCDate();
  const clampedDay = Math.min(day, lastDayPrevYearMonth);
  const startDate = new Date(Date.UTC(year - 1, month - 1, clampedDay + 1));
  return startDate.toISOString().slice(0, 10);
}

/**
 * Calcule une fenêtre glissante de 12 mois calendaires complets se terminant juste avant `anchorMonth`
 * (par ex. pour `anchorMonth = '2026-12'`, couvre du `2025-12-01` au `2026-11-30`).
 */
export function computeRollingMonthWindow(
  anchorMonth: string,
  allDates: string[] = [],
): RollingYearWindow {
  const match = /^(\d{4})-(\d{2})$/.exec(anchorMonth);
  const now = new Date();
  const year = match ? Number(match[1]) : now.getUTCFullYear();
  const month = match ? Number(match[2]) : now.getUTCMonth() + 1;

  const startDate = new Date(Date.UTC(year - 1, month - 1, 1));
  const endDate = new Date(Date.UTC(year, month - 1, 0));
  const from = startDate.toISOString().slice(0, 10);
  const to = endDate.toISOString().slice(0, 10);

  const validDates = allDates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (validDates.length === 0) {
    return { from, to, monthsDivisor: 12 };
  }

  let earliest = validDates[0];
  for (const d of validDates) {
    if (d < earliest) earliest = d;
  }

  if (earliest <= from || earliest > to) {
    return { from, to, monthsDivisor: 12 };
  }

  return { from, to, monthsDivisor: computeSpanMonthsDivisor(earliest, to) };
}

export function computeRollingYearWindow(
  dates: string[],
  fallbackEndDate = new Date().toISOString().slice(0, 10),
): RollingYearWindow {
  const validDates = dates.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d));
  if (validDates.length === 0) {
    return {
      from: computeRollingYearStart(fallbackEndDate),
      to: fallbackEndDate,
      monthsDivisor: 12,
    };
  }

  let earliest = validDates[0];
  let latest = validDates[0];
  for (const d of validDates) {
    if (d < earliest) earliest = d;
    if (d > latest) latest = d;
  }

  const from = computeRollingYearStart(latest);
  if (earliest <= from) {
    return { from, to: latest, monthsDivisor: 12 };
  }

  return { from, to: latest, monthsDivisor: computeSpanMonthsDivisor(earliest, latest) };
}

export function accumulateAccountSummary(
  map: Map<string, AccountFlowSummary>,
  tx: Transaction,
  tag: FileTag | null,
): void {
  const iban = tx.accountIban?.trim() || '__missing__';
  const prev = map.get(iban);
  if (prev) {
    if (tx.amount >= 0) prev.income += tx.amount;
    else prev.expenses += Math.abs(tx.amount);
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
      color: tag?.color ?? (iban === '__missing__' ? '#f59e0b' : '#10b981'),
      income: tx.amount >= 0 ? tx.amount : 0,
      expenses: tx.amount < 0 ? Math.abs(tx.amount) : 0,
      count: 1,
    });
  }
}

export function finalizeAccountSummaries(
  map: Map<string, AccountFlowSummary>,
  divisor: number,
): AccountFlowSummary[] {
  return Array.from(map.values())
    .map((a) => ({
      ...a,
      income: a.income / divisor,
      expenses: a.expenses / divisor,
    }))
    .sort((a, b) => b.income + b.expenses - (a.income + a.expenses));
}

export function buildCategoryMonthlyBarDatasets(
  transactions: Transaction[],
  months: string[],
  catMap: Map<string, Category>,
  groupLevel: 1 | 2,
  stackName: string,
  fallbackColor: string,
): ChartDataset<'bar' | 'line', number[]>[] {
  const catTotals = new Map<string, Map<string, number>>();
  for (const tx of transactions) {
    const ym = tx.date.slice(0, 7);
    let cid = UNCATEGORIZED_ID;
    if (tx.categoryId && catMap.has(tx.categoryId)) {
      cid =
        groupLevel === 1
          ? (getLevel1Category(tx.categoryId, catMap)?.id ?? tx.categoryId)
          : tx.categoryId;
    }
    let monthMap = catTotals.get(cid);
    if (!monthMap) {
      monthMap = new Map<string, number>();
      catTotals.set(cid, monthMap);
    }
    monthMap.set(ym, (monthMap.get(ym) ?? 0) + Math.abs(tx.amount));
  }

  return Array.from(catTotals.entries()).map(([cid, monthMap]) => {
    const label =
      cid === UNCATEGORIZED_ID
        ? 'Non catégorisé'
        : groupLevel === 2
          ? getCategoryFullLabel(cid, catMap)
          : (catMap.get(cid)?.name ?? 'Non catégorisé');

    const color =
      cid === UNCATEGORIZED_ID ? '#cbd5e1' : getCategoryEffectiveColor(cid, catMap, fallbackColor);

    return {
      type: 'bar' as const,
      label,
      data: months.map((m) => Math.round((monthMap.get(m) ?? 0) * 100) / 100),
      backgroundColor: color,
      borderRadius: 4,
      stack: stackName,
      order: 2,
    };
  });
}

export function buildAverageLineDataset(
  label: string,
  months: string[],
  value: number,
  color: string,
  stack?: string,
): ChartDataset<'line', number[]> {
  const rounded = Math.round(value * 100) / 100;
  return {
    type: 'line' as const,
    label,
    data: months.map(() => rounded),
    borderColor: color,
    backgroundColor: color,
    borderWidth: 2,
    borderDash: [6, 4],
    pointRadius: 0,
    pointHoverRadius: 4,
    fill: false,
    ...(stack ? { stack } : {}),
    order: 0,
  };
}
