import { Injectable } from '@angular/core';
import type { ChartDataset } from 'chart.js';
import {
  CATEGORY_COLOR_PALETTE,
  Category,
  FileTag,
  IbanGroup,
  Transaction,
  UNCATEGORIZED_ID,
  getCategoryAndDescendantIds,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  getLevel1Category,
} from '../../models';
import {
  AccountFlowSummary,
  CategorySlice,
  DashboardKpiCard,
  DashboardTab,
  InterAccountSlice,
  PeriodMode,
  RollingYearWindow,
  TopMerchant,
  accumulateAccountSummary,
  buildAverageLineDataset,
  buildCategoryMonthlyBarDatasets,
  finalizeAccountSummaries,
} from './dashboard.models';

export interface ExpenseKpis {
  income: number;
  expenses: number;
  net: number;
  totalIncome: number;
  totalExpenses: number;
  totalNet: number;
  savingsRate: number;
  categorizedPct: number;
}

export interface IncomeKpis {
  income: number;
  totalIncome: number;
  count: number;
  avgCountPerMonth: number;
  avgPerTx: number;
  categorizedPct: number;
}

export interface InterAccountKpis {
  inflows: number;
  outflows: number;
  net: number;
  totalInflows: number;
  totalOutflows: number;
  totalNet: number;
  count: number;
  inflowCount: number;
  outflowCount: number;
}

export interface PeriodFilterCriteria {
  mode: PeriodMode;
  selectedYear: number;
  selectedQuarter: number;
  selectedMonth: string;
  customFrom: string;
  customTo: string;
  rollingWin: RollingYearWindow | null;
}

export interface MonthlyChartConfig {
  title: string;
  subtitle: string;
  emptyMessage: string;
  labels: string[];
  datasets: ChartDataset<'bar' | 'line', number[]>[];
  stacked: boolean;
}

/**
 * Pure domain analytics and chart-dataset builder service for the Dashboard feature.
 */
@Injectable({ providedIn: 'root' })
export class DashboardAnalyticsService {
  matchesPeriod(tx: Transaction, criteria: PeriodFilterCriteria): boolean {
    switch (criteria.mode) {
      case 'all':
      default:
        return true;
      case 'year':
        return tx.date.startsWith(String(criteria.selectedYear));
      case 'last12m_avg':
        return (
          criteria.rollingWin !== null &&
          tx.date >= criteria.rollingWin.from &&
          tx.date <= criteria.rollingWin.to
        );
      case 'month':
        return tx.date.startsWith(criteria.selectedMonth);
      case 'quarter': {
        const y = Number(tx.date.slice(0, 4));
        const m = Number(tx.date.slice(5, 7));
        return y === criteria.selectedYear && Math.floor((m - 1) / 3) + 1 === criteria.selectedQuarter;
      }
      case 'custom':
        return (
          (!criteria.customFrom || tx.date >= criteria.customFrom) &&
          (!criteria.customTo || tx.date <= criteria.customTo)
        );
    }
  }

  filterByCategory(
    list: readonly Transaction[],
    selectedCategoryId: string | null,
    categories: Category[],
    catMap: Map<string, Category>,
  ): Transaction[] {
    if (!selectedCategoryId) return [...list];

    if (selectedCategoryId === UNCATEGORIZED_ID) {
      return list.filter((tx) => !tx.categoryId || !catMap.has(tx.categoryId));
    }

    const matchingIds = getCategoryAndDescendantIds(selectedCategoryId, categories);
    return list.filter((tx) => tx.categoryId !== undefined && matchingIds.has(tx.categoryId));
  }

  computeExpenseKpis(
    list: readonly Transaction[],
    divisor: number,
    catMap: Map<string, Category>,
  ): ExpenseKpis {
    let totalIncome = 0;
    let totalExpenses = 0;
    let categorized = 0;

    for (const tx of list) {
      if (tx.amount >= 0) totalIncome += tx.amount;
      else totalExpenses += Math.abs(tx.amount);
      if (tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID && catMap.has(tx.categoryId)) {
        categorized++;
      }
    }

    const totalNet = totalIncome - totalExpenses;
    return {
      income: totalIncome / divisor,
      expenses: totalExpenses / divisor,
      net: totalNet / divisor,
      totalIncome,
      totalExpenses,
      totalNet,
      savingsRate: totalIncome > 0 ? ((totalIncome - totalExpenses) / totalIncome) * 100 : 0,
      categorizedPct: list.length > 0 ? (categorized / list.length) * 100 : 100,
    };
  }

  computeIncomeKpis(
    list: readonly Transaction[],
    divisor: number,
    catMap: Map<string, Category>,
  ): IncomeKpis {
    let totalIncome = 0;
    let categorized = 0;

    for (const tx of list) {
      totalIncome += tx.amount;
      if (tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID && catMap.has(tx.categoryId)) {
        categorized++;
      }
    }

    const count = list.length;
    return {
      income: totalIncome / divisor,
      totalIncome,
      count,
      avgCountPerMonth: count / divisor,
      avgPerTx: count > 0 ? totalIncome / count : 0,
      categorizedPct: count > 0 ? (categorized / count) * 100 : 100,
    };
  }

  computeInterAccountKpis(list: readonly Transaction[], divisor: number): InterAccountKpis {
    let totalInflows = 0;
    let totalOutflows = 0;
    let inflowCount = 0;
    let outflowCount = 0;

    for (const tx of list) {
      if (tx.amount >= 0) {
        totalInflows += tx.amount;
        inflowCount++;
      } else {
        totalOutflows += Math.abs(tx.amount);
        outflowCount++;
      }
    }

    const totalNet = totalInflows - totalOutflows;
    return {
      inflows: totalInflows / divisor,
      outflows: totalOutflows / divisor,
      net: totalNet / divisor,
      totalInflows,
      totalOutflows,
      totalNet,
      count: list.length,
      inflowCount,
      outflowCount,
    };
  }

  buildKpiCards(
    tab: DashboardTab,
    isAvg: boolean,
    kpis: ExpenseKpis,
    incomeKpis: IncomeKpis,
    interAccountKpis: InterAccountKpis,
  ): DashboardKpiCard[] {
    switch (tab) {
      case 'income':
        return [
          {
            id: 'income-total',
            label: isAvg ? 'Avg. Monthly Income' : 'Total Income',
            value: incomeKpis.income,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: incomeKpis.totalIncome } : undefined,
          },
          {
            id: 'income-count',
            label: 'Income Count',
            value: incomeKpis.count,
            format: 'integer',
            valueClass: 'text-slate-900 dark:text-white',
            secondaryText: isAvg ? `${incomeKpis.avgCountPerMonth.toFixed(1)} / mo` : undefined,
          },
          {
            id: 'income-avg',
            label: 'Average per Entry',
            value: incomeKpis.count > 0 ? incomeKpis.avgPerTx : null,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
          },
          {
            id: 'income-cat',
            label: 'Categorized',
            value: incomeKpis.categorizedPct,
            format: 'percent',
            valueClass: 'text-slate-900 dark:text-white',
            link:
              incomeKpis.categorizedPct < 100
                ? {
                    label: 'Complete →',
                    routerLink: '/transactions',
                    queryParams: { category: 'uncategorized' },
                    colorClass: 'text-emerald-600 dark:text-emerald-400',
                  }
                : undefined,
          },
        ];

      case 'interaccount':
        return [
          {
            id: 'ic-inflows',
            label: isAvg ? 'Inter-account Inflows / mo' : 'Inter-account Inflows',
            value: interAccountKpis.inflows,
            format: 'currency',
            prefix: '+',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg
              ? { label: 'Total', prefix: '+', amount: interAccountKpis.totalInflows }
              : undefined,
          },
          {
            id: 'ic-outflows',
            label: isAvg ? 'Inter-account Outflows / mo' : 'Inter-account Outflows',
            value: interAccountKpis.outflows,
            format: 'currency',
            prefix: '-',
            valueClass: 'text-sky-600 dark:text-sky-400',
            secondaryCurrency: isAvg
              ? { label: 'Total', prefix: '-', amount: interAccountKpis.totalOutflows }
              : undefined,
          },
          {
            id: 'ic-net',
            label: isAvg ? 'Net Inter-account / mo' : 'Net Inter-account',
            value: interAccountKpis.net,
            format: 'currency',
            valueClass:
              interAccountKpis.net >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg
              ? { label: 'Total', amount: interAccountKpis.totalNet }
              : undefined,
          },
          {
            id: 'ic-count',
            label: 'Transactions',
            value: interAccountKpis.count,
            format: 'integer',
            valueClass: 'text-slate-900 dark:text-white',
            secondaryText: `${interAccountKpis.inflowCount} inflow(s) · ${interAccountKpis.outflowCount} outflow(s)`,
            link: {
              label: 'Manage rules →',
              routerLink: '/settings',
              queryParams: { tab: 'transfers' },
              colorClass: 'text-sky-600 dark:text-sky-400',
            },
          },
        ];

      case 'expenses':
      default:
        return [
          {
            id: 'exp-income',
            label: isAvg ? 'Avg. Monthly Income' : 'Total Income',
            value: kpis.income,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: kpis.totalIncome } : undefined,
          },
          {
            id: 'exp-expenses',
            label: isAvg ? 'Avg. Monthly Expenses' : 'Total Expenses',
            value: kpis.expenses,
            format: 'currency',
            valueClass: 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: kpis.totalExpenses } : undefined,
          },
          {
            id: 'exp-net',
            label: isAvg ? 'Avg. Monthly Net' : 'Net Balance',
            value: kpis.net,
            format: 'currency',
            valueClass:
              kpis.net >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: kpis.totalNet } : undefined,
          },
          {
            id: 'exp-savings',
            label: 'Savings Rate',
            value: kpis.income > 0 ? kpis.savingsRate : null,
            format: 'percent',
            digitsInfo: '1.1-1',
            valueClass:
              kpis.savingsRate >= 0
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-rose-600 dark:text-rose-400',
          },
          {
            id: 'exp-cat',
            label: 'Categorized',
            value: kpis.categorizedPct,
            format: 'percent',
            valueClass: 'text-slate-900 dark:text-white',
            link:
              kpis.categorizedPct < 100
                ? {
                    label: 'Complete →',
                    routerLink: '/transactions',
                    queryParams: { category: 'uncategorized' },
                    colorClass: 'text-indigo-600 dark:text-indigo-400',
                  }
                : undefined,
          },
        ];
    }
  }

  buildAccountBreakdown(
    list: readonly Transaction[],
    tagMap: Map<string, FileTag>,
    divisor: number,
  ): AccountFlowSummary[] {
    const byAccount = new Map<string, AccountFlowSummary>();
    for (const tx of list) {
      accumulateAccountSummary(byAccount, tx, tagMap.get(tx.id) ?? null);
    }
    return finalizeAccountSummaries(byAccount, divisor);
  }

  buildCategorySlices(
    list: readonly Transaction[],
    catMap: Map<string, Category>,
    level: 1 | 2,
    divisor: number,
  ): CategorySlice[] {
    const totals = new Map<string, { total: number; count: number }>();
    let grandTotal = 0;

    for (const tx of list) {
      let bucketId = UNCATEGORIZED_ID;
      if (tx.categoryId && catMap.has(tx.categoryId)) {
        bucketId =
          level === 1
            ? (getLevel1Category(tx.categoryId, catMap)?.id ?? tx.categoryId)
            : tx.categoryId;
      }

      const abs = Math.abs(tx.amount);
      grandTotal += abs;
      const prev = totals.get(bucketId);
      if (prev) {
        prev.total += abs;
        prev.count++;
      } else {
        totals.set(bucketId, { total: abs, count: 1 });
      }
    }

    return Array.from(totals.entries())
      .map(([categoryId, data]) => ({
        categoryId,
        name:
          categoryId === UNCATEGORIZED_ID
            ? 'Uncategorized'
            : level === 2
              ? getCategoryFullLabel(categoryId, catMap)
              : (catMap.get(categoryId)?.name ?? 'Uncategorized'),
        color:
          categoryId === UNCATEGORIZED_ID
            ? '#cbd5e1'
            : getCategoryEffectiveColor(categoryId, catMap, '#cbd5e1'),
        total: Math.round((data.total / divisor) * 100) / 100,
        count: data.count,
        sharePct: grandTotal > 0 ? (data.total / grandTotal) * 100 : 0,
      }))
      .sort((a, b) => b.total - a.total);
  }

  buildSubcategoryBreakdown(
    list: readonly Transaction[],
    parentId: string | null,
    chartLevel: 1 | 2,
    categories: Category[],
    catMap: Map<string, Category>,
    divisor: number,
  ): CategorySlice[] {
    if (chartLevel !== 1 || !parentId) return [];
    if (!categories.some((c) => c.parentId === parentId)) return [];

    const validSet = getCategoryAndDescendantIds(parentId, categories);
    const totals = new Map<string, { total: number; count: number }>();
    let parentTotal = 0;

    for (const tx of list) {
      if (!tx.categoryId || !validSet.has(tx.categoryId)) continue;
      const abs = Math.abs(tx.amount);
      parentTotal += abs;
      const prev = totals.get(tx.categoryId);
      if (prev) {
        prev.total += abs;
        prev.count++;
      } else {
        totals.set(tx.categoryId, { total: abs, count: 1 });
      }
    }

    if (totals.size === 0) return [];

    const parentName = catMap.get(parentId)?.name ?? '';
    const parentPrefix = parentName ? `${parentName} › ` : '';

    return Array.from(totals.entries())
      .map(([cid, data]) => {
        const cat = catMap.get(cid);
        const fullLabel = getCategoryFullLabel(cid, catMap, 'Other');
        const relativeLabel =
          parentPrefix && fullLabel.startsWith(parentPrefix)
            ? fullLabel.slice(parentPrefix.length)
            : (cat?.name ?? 'Other');
        return {
          categoryId: cid,
          name: cid === parentId ? `${cat?.name ?? 'Category'} (general)` : relativeLabel,
          color: getCategoryEffectiveColor(cid, catMap, '#94a3b8'),
          total: Math.round((data.total / divisor) * 100) / 100,
          count: data.count,
          sharePct: parentTotal > 0 ? (data.total / parentTotal) * 100 : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }

  buildInterAccountSlices(
    list: readonly Transaction[],
    groupLabels: Map<string, string>,
    divisor: number,
  ): InterAccountSlice[] {
    const grouped = new Map<
      string,
      { inflows: number; outflows: number; volume: number; count: number }
    >();
    let grandVolume = 0;

    for (const tx of list) {
      const label = groupLabels.get(tx.id) ?? 'Other inter-account';
      const abs = Math.abs(tx.amount);
      grandVolume += abs;
      const prev = grouped.get(label);
      if (prev) {
        if (tx.amount >= 0) prev.inflows += tx.amount;
        else prev.outflows += abs;
        prev.volume += abs;
        prev.count++;
      } else {
        grouped.set(label, {
          inflows: tx.amount >= 0 ? tx.amount : 0,
          outflows: tx.amount < 0 ? abs : 0,
          volume: abs,
          count: 1,
        });
      }
    }

    return Array.from(grouped.entries())
      .sort((a, b) => b[1].volume - a[1].volume)
      .map(([name, data], idx) => ({
        key: name,
        name,
        color: CATEGORY_COLOR_PALETTE[idx % CATEGORY_COLOR_PALETTE.length],
        totalVolume: Math.round((data.volume / divisor) * 100) / 100,
        inflows: Math.round((data.inflows / divisor) * 100) / 100,
        outflows: Math.round((data.outflows / divisor) * 100) / 100,
        net: Math.round(((data.inflows - data.outflows) / divisor) * 100) / 100,
        count: data.count,
        sharePct: grandVolume > 0 ? (data.volume / grandVolume) * 100 : 0,
      }));
  }

  extractSortedMonths(list: readonly Transaction[]): string[] {
    const months = new Set<string>();
    for (const tx of list) months.add(tx.date.slice(0, 7));
    return Array.from(months).sort();
  }

  buildTopCounterparties(
    list: readonly Transaction[],
    divisor: number,
    resolveIbanGroup: (iban?: string | null) => IbanGroup | null,
  ): TopMerchant[] {
    const byMerchant = new Map<string, { total: number; count: number; ibanGroupCount?: number }>();

    for (const tx of list) {
      const ibanGroup = resolveIbanGroup(tx.counterpartyIban);
      const name =
        ibanGroup?.name || tx.merchantName?.trim() || tx.counterpartyName?.trim() || 'Unknown';
      const abs = Math.abs(tx.amount);
      const prev = byMerchant.get(name);
      if (prev) {
        prev.total += abs;
        prev.count++;
        if (ibanGroup) {
          prev.ibanGroupCount = Math.max(prev.ibanGroupCount ?? 0, ibanGroup.ibans.length);
        }
      } else {
        byMerchant.set(name, {
          total: abs,
          count: 1,
          ibanGroupCount: ibanGroup?.ibans.length,
        });
      }
    }

    const sorted = Array.from(byMerchant.entries())
      .map(([name, data]) => ({
        name,
        total: Math.round((data.total / divisor) * 100) / 100,
        count: data.count,
        sharePct: 0,
        ibanGroupCount: data.ibanGroupCount,
      }))
      .sort((a, b) => b.total - a.total)
      .slice(0, 10);

    const maxVal = sorted[0]?.total ?? 1;
    for (const item of sorted) {
      item.sharePct = Math.max(4, (item.total / maxVal) * 100);
    }
    return sorted;
  }

  buildMonthlyChartConfig(params: {
    tab: DashboardTab;
    isAvg: boolean;
    catMap: Map<string, Category>;
    groupLevel: 1 | 2;
    groupingLabel: string;
    expenseMonths: string[];
    incomeMonths: string[];
    interAccountMonths: string[];
    filteredTransactions: Transaction[];
    filteredIncomeTransactions: Transaction[];
    filteredInterAccountTransactions: Transaction[];
    kpis: ExpenseKpis;
    incomeKpis: IncomeKpis;
    interAccountKpis: InterAccountKpis;
  }): MonthlyChartConfig {
    const { tab, isAvg, catMap, groupLevel, groupingLabel } = params;

    if (tab === 'interaccount') {
      const months = params.interAccountMonths;
      const kpi = params.interAccountKpis;
      const inflowsByMonth = new Map<string, number>();
      const outflowsByMonth = new Map<string, number>();

      for (const tx of params.filteredInterAccountTransactions) {
        const ym = tx.date.slice(0, 7);
        if (tx.amount >= 0) inflowsByMonth.set(ym, (inflowsByMonth.get(ym) ?? 0) + tx.amount);
        else outflowsByMonth.set(ym, (outflowsByMonth.get(ym) ?? 0) + Math.abs(tx.amount));
      }

      const datasets: ChartDataset<'bar' | 'line', number[]>[] = [
        {
          type: 'bar',
          label: 'Inter-account inflows',
          data: months.map((m) => Math.round((inflowsByMonth.get(m) ?? 0) * 100) / 100),
          backgroundColor: '#10b981',
          borderRadius: 4,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Inter-account outflows',
          data: months.map((m) => Math.round((outflowsByMonth.get(m) ?? 0) * 100) / 100),
          backgroundColor: '#0284c7',
          borderRadius: 4,
          order: 2,
        },
      ];

      if (isAvg) {
        if (kpi.inflows > 0) {
          datasets.push(buildAverageLineDataset('Avg. inflows / mo', months, kpi.inflows, '#059669'));
        }
        if (kpi.outflows > 0) {
          datasets.push(
            buildAverageLineDataset('Avg. outflows / mo', months, kpi.outflows, '#0369a1'),
          );
        }
      }

      return {
        title: 'Monthly Inter-account Flow Trend',
        subtitle: 'Monthly inter-account inflows vs. outflows',
        emptyMessage: 'No monthly data in this period.',
        labels: months,
        datasets,
        stacked: false,
      };
    }

    if (tab === 'income') {
      const months = params.incomeMonths;
      const kpi = params.incomeKpis;
      const datasets: ChartDataset<'bar' | 'line', number[]>[] = [
        ...buildCategoryMonthlyBarDatasets(
          params.filteredIncomeTransactions,
          months,
          catMap,
          groupLevel,
          'income',
          '#10b981',
        ),
        ...(isAvg && kpi.income > 0
          ? [
              buildAverageLineDataset(
                'Avg. income / mo',
                months,
                kpi.income,
                '#059669',
                'avg-income-line',
              ),
            ]
          : []),
      ];

      return {
        title: 'Monthly Income Trend',
        subtitle: isAvg
          ? `Stacked bars (${groupingLabel}) by category + dashed monthly average`
          : `Stacked bars (${groupingLabel}) in category colors`,
        emptyMessage: 'No monthly income in this period.',
        labels: months,
        datasets,
        stacked: true,
      };
    }

    const months = params.expenseMonths;
    const kpi = params.kpis;
    const incomeByMonth = new Map<string, number>();
    const expenseTxs: Transaction[] = [];

    for (const tx of params.filteredTransactions) {
      if (tx.amount >= 0) {
        const ym = tx.date.slice(0, 7);
        incomeByMonth.set(ym, (incomeByMonth.get(ym) ?? 0) + tx.amount);
      } else {
        expenseTxs.push(tx);
      }
    }

    const barDatasets = buildCategoryMonthlyBarDatasets(
      expenseTxs,
      months,
      catMap,
      groupLevel,
      'expenses',
      '#cbd5e1',
    );
    const incomeDataset: ChartDataset<'bar' | 'line', number[]> = {
      type: 'line',
      label: 'Income',
      data: months.map((m) => Math.round((incomeByMonth.get(m) ?? 0) * 100) / 100),
      borderColor: '#10b981',
      backgroundColor: '#10b981',
      borderWidth: 2.5,
      pointRadius: 3.5,
      pointHoverRadius: 5,
      tension: 0.25,
      fill: false,
      stack: 'income-line',
      order: 1,
    };

    const avgLineDatasets: ChartDataset<'bar' | 'line', number[]>[] = isAvg
      ? [
          buildAverageLineDataset(
            'Avg. expenses / mo',
            months,
            kpi.expenses,
            '#f43f5e',
            'avg-expenses-line',
          ),
          ...(kpi.income > 0
            ? [
                buildAverageLineDataset(
                  'Avg. income / mo',
                  months,
                  kpi.income,
                  '#059669',
                  'avg-income-line',
                ),
              ]
            : []),
        ]
      : [];

    return {
      title: 'Monthly Expenses & Income Trend',
      subtitle: isAvg
        ? `Stacked bars (${groupingLabel}) in category colors + dashed monthly averages`
        : `Stacked bars (${groupingLabel}) in category colors + green income line`,
      emptyMessage: 'No monthly data in this period.',
      labels: months,
      datasets: [...barDatasets, incomeDataset, ...avgLineDatasets],
      stacked: true,
    };
  }
}
