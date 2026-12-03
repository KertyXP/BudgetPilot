import { Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import type { ChartDataset } from 'chart.js';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { ThemeService } from '../../core/services/theme.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  CATEGORY_COLOR_PALETTE,
  FileTag,
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  getCategoryAndDescendantIds,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  getLevel1Category,
} from '../../models';
import { DashboardAccountBreakdownComponent } from './components/dashboard-account-breakdown/dashboard-account-breakdown.component';
import { DashboardDonutCardComponent } from './components/dashboard-donut-card/dashboard-donut-card.component';
import { DashboardFilterBannerComponent } from './components/dashboard-filter-banner/dashboard-filter-banner.component';
import { DashboardInteraccountListComponent } from './components/dashboard-interaccount-list/dashboard-interaccount-list.component';
import { DashboardKpiGridComponent } from './components/dashboard-kpi-grid/dashboard-kpi-grid.component';
import { DashboardMonthlyChartCardComponent } from './components/dashboard-monthly-chart-card/dashboard-monthly-chart-card.component';
import { DashboardPeriodBarComponent } from './components/dashboard-period-bar/dashboard-period-bar.component';
import { DashboardTopCounterpartiesComponent } from './components/dashboard-top-counterparties/dashboard-top-counterparties.component';
import {
  AccountFlowSummary,
  CategorySlice,
  DashboardAccent,
  DashboardKpiCard,
  DashboardTab,
  DonutSliceItem,
  FR_MONTHS_LONG,
  InterAccountSlice,
  PeriodMode,
  RollingYearWindow,
  TopMerchant,
  accumulateAccountSummary,
  buildAverageLineDataset,
  buildCategoryMonthlyBarDatasets,
  computeRollingMonthWindow,
  finalizeAccountSummaries,
  formatYearMonthShort,
  shiftYearMonth,
} from './dashboard.models';

export {
  computeRollingMonthWindow,
  computeRollingYearWindow,
  type DashboardTab,
  type PeriodMode,
  type RollingYearWindow,
} from './dashboard.models';

interface DashboardTabDescriptor {
  id: DashboardTab;
  label: string;
  count: number;
  activeTabClass: string;
  activeBadgeClass: string;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [
    RouterLink,
    DashboardPeriodBarComponent,
    DashboardFilterBannerComponent,
    DashboardKpiGridComponent,
    DashboardAccountBreakdownComponent,
    DashboardDonutCardComponent,
    DashboardMonthlyChartCardComponent,
    DashboardTopCounterpartiesComponent,
    DashboardInteraccountListComponent,
    TransactionDetailModalComponent,
  ],
  templateUrl: './dashboard.component.html',
})
export class DashboardComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  readonly activeTab = signal<DashboardTab>('expenses');
  readonly periodMode = signal<PeriodMode>('year');
  readonly selectedYear = signal<number>(new Date().getFullYear());
  readonly selectedQuarter = signal<number>(Math.floor(new Date().getMonth() / 3) + 1);
  readonly selectedMonth = signal<string>(new Date().toISOString().slice(0, 7));
  readonly rollingAnchorMonth = signal<string>(new Date().toISOString().slice(0, 7));
  readonly customFrom = signal<string>(`${new Date().getFullYear()}-01-01`);
  readonly customTo = signal<string>(new Date().toISOString().slice(0, 10));
  readonly selectedCategoryId = signal<string | null>(null);
  readonly selectedInterAccountGroup = signal<string | null>(null);
  readonly chartLevel = signal<1 | 2>(1);
  readonly detailTransaction = signal<Transaction | null>(null);

  private initializedYearFromData = false;

  readonly isMonthlyAverageMode = computed(() => this.periodMode() === 'last12m_avg');

  readonly rollingYearWindow = computed<RollingYearWindow>(() => {
    const active = this.state.activeTransactions();
    const source = active.length > 0 ? active : this.state.transactions();
    return computeRollingMonthWindow(
      this.rollingAnchorMonth(),
      source.map((tx) => tx.date),
    );
  });

  readonly rollingWindowShortLabel = computed<string>(() => {
    const win = this.rollingYearWindow();
    return `${formatYearMonthShort(win.from.slice(0, 7))} – ${formatYearMonthShort(win.to.slice(0, 7))}`;
  });

  readonly amountDivisor = computed<number>(() =>
    this.isMonthlyAverageMode() ? this.rollingYearWindow().monthsDivisor : 1,
  );

  readonly canNavigatePeriod = computed<boolean>(() => {
    const mode = this.periodMode();
    if (mode === 'month' || mode === 'quarter' || mode === 'year' || mode === 'last12m_avg') {
      return true;
    }
    if (mode === 'custom') {
      return (
        /^\d{4}-\d{2}-\d{2}$/.test(this.customFrom()) && /^\d{4}-\d{2}-\d{2}$/.test(this.customTo())
      );
    }
    return false;
  });

  readonly selectedMonthShortLabel = computed<string>(() =>
    formatYearMonthShort(this.selectedMonth()),
  );

  readonly periodLabel = computed(() => {
    switch (this.periodMode()) {
      case 'month': {
        const [yStr, mStr] = this.selectedMonth().split('-');
        const m = Number(mStr);
        return Number.isFinite(m) && m >= 1 && m <= 12
          ? `${FR_MONTHS_LONG[m - 1]} ${yStr}`
          : `Mois ${this.selectedMonth()}`;
      }
      case 'quarter':
        return `Trimestre T${this.selectedQuarter()} ${this.selectedYear()}`;
      case 'year':
        return `Année ${this.selectedYear()}`;
      case 'last12m_avg': {
        const win = this.rollingYearWindow();
        return `Moyenne / mois (${formatIsoDateFr(win.from)} → ${formatIsoDateFr(win.to)}, ÷ ${win.monthsDivisor} mois)`;
      }
      case 'custom':
        return `Du ${formatIsoDateFr(this.customFrom())} au ${formatIsoDateFr(this.customTo())}`;
      case 'all':
      default:
        return 'Tout l’historique';
    }
  });

  readonly fileTagByTxId = computed<Map<string, FileTag>>(() => {
    const map = new Map<string, FileTag>();
    for (const tx of this.state.transactions()) {
      const tag = this.state.getTransactionFileTag(tx);
      if (tag) map.set(tx.id, tag);
    }
    return map;
  });

  /** Transactions actives (hors intercompte) filtrées par période, triées par date décroissante */
  readonly periodTransactions = computed<Transaction[]>(() => {
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;
    return this.state
      .activeTransactions()
      .filter((tx) => this.matchesSelectedPeriod(tx, mode, rollingWin))
      .sort(compareTransactionsByDateDesc);
  });

  readonly periodExpenseCount = computed<number>(
    () => this.periodTransactions().filter((tx) => tx.amount < 0).length,
  );

  readonly periodIncomeTransactions = computed<Transaction[]>(() =>
    this.periodTransactions().filter((tx) => tx.amount > 0),
  );

  readonly periodInterAccountTransactions = computed<Transaction[]>(() => {
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;
    return this.state
      .interAccountTransactions()
      .filter((tx) => this.matchesSelectedPeriod(tx, mode, rollingWin))
      .sort(compareTransactionsByDateDesc);
  });

  readonly dashboardTabs = computed<DashboardTabDescriptor[]>(() => [
    {
      id: 'expenses',
      label: 'Dépenses',
      count: this.periodExpenseCount(),
      activeTabClass:
        'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400',
      activeBadgeClass: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
    },
    {
      id: 'income',
      label: 'Rentrées',
      count: this.periodIncomeTransactions().length,
      activeTabClass:
        'border-emerald-600 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400',
      activeBadgeClass:
        'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
    },
    {
      id: 'interaccount',
      label: 'Intercomptes',
      count: this.periodInterAccountTransactions().length,
      activeTabClass: 'border-sky-600 text-sky-600 dark:border-sky-400 dark:text-sky-400',
      activeBadgeClass: 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300',
    },
  ]);

  readonly selectedParentId = computed<string | null>(() => {
    const active = this.selectedCategoryId();
    if (!active || active === UNCATEGORIZED_ID) return null;
    return this.state.categoryMap().get(active)?.parentId ?? null;
  });

  readonly activeLevel1Id = computed<string | null>(() => {
    const active = this.selectedCategoryId();
    if (!active || active === UNCATEGORIZED_ID) return null;
    return getLevel1Category(active, this.state.categoryMap())?.id ?? null;
  });

  readonly filteredTransactions = computed<Transaction[]>(() =>
    this.filterBySelectedCategory(this.periodTransactions()),
  );

  readonly filteredIncomeTransactions = computed<Transaction[]>(() =>
    this.filterBySelectedCategory(this.periodIncomeTransactions()),
  );

  readonly interAccountGroupLabelByTxId = computed<Map<string, string>>(() => {
    const map = new Map<string, string>();
    for (const tx of this.periodInterAccountTransactions()) {
      map.set(tx.id, this.getInterAccountGroupLabel(tx));
    }
    return map;
  });

  readonly filteredInterAccountTransactions = computed<Transaction[]>(() => {
    const grp = this.selectedInterAccountGroup();
    const list = this.periodInterAccountTransactions();
    if (!grp) return list;
    const labels = this.interAccountGroupLabelByTxId();
    return list.filter((tx) => labels.get(tx.id) === grp);
  });

  readonly kpis = computed(() => {
    const list = this.filteredTransactions();
    const divisor = this.amountDivisor();
    let totalIncome = 0;
    let totalExpenses = 0;
    let categorized = 0;
    const validIds = new Set(this.state.rules().categories.map((c) => c.id));

    for (const tx of list) {
      if (tx.amount >= 0) totalIncome += tx.amount;
      else totalExpenses += Math.abs(tx.amount);
      if (tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID && validIds.has(tx.categoryId)) {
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
  });

  readonly incomeKpis = computed(() => {
    const list = this.filteredIncomeTransactions();
    const divisor = this.amountDivisor();
    const validIds = new Set(this.state.rules().categories.map((c) => c.id));
    let totalIncome = 0;
    let categorized = 0;

    for (const tx of list) {
      totalIncome += tx.amount;
      if (tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID && validIds.has(tx.categoryId)) {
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
  });

  readonly interAccountKpis = computed(() => {
    const list = this.filteredInterAccountTransactions();
    const divisor = this.amountDivisor();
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
  });

  readonly activeKpiCards = computed<DashboardKpiCard[]>(() => {
    const isAvg = this.isMonthlyAverageMode();
    switch (this.activeTab()) {
      case 'income': {
        const k = this.incomeKpis();
        return [
          {
            id: 'income-total',
            label: isAvg ? 'Rentrées moyennes / mois' : 'Rentrées totales',
            value: k.income,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: k.totalIncome } : undefined,
          },
          {
            id: 'income-count',
            label: 'Nombre de rentrées',
            value: k.count,
            format: 'integer',
            valueClass: 'text-slate-900 dark:text-white',
            secondaryText: isAvg ? `${k.avgCountPerMonth.toFixed(1)} / mois` : undefined,
          },
          {
            id: 'income-avg',
            label: 'Montant moyen / rentrée',
            value: k.count > 0 ? k.avgPerTx : null,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
          },
          {
            id: 'income-cat',
            label: 'Catégorisées',
            value: k.categorizedPct,
            format: 'percent',
            valueClass: 'text-slate-900 dark:text-white',
            link:
              k.categorizedPct < 100
                ? {
                    label: 'Compléter →',
                    routerLink: '/transactions',
                    queryParams: { category: 'uncategorized' },
                    colorClass: 'text-emerald-600 dark:text-emerald-400',
                  }
                : undefined,
          },
        ];
      }
      case 'interaccount': {
        const k = this.interAccountKpis();
        return [
          {
            id: 'ic-inflows',
            label: isAvg ? 'Entrées intercompte / mois' : 'Entrées intercompte',
            value: k.inflows,
            format: 'currency',
            prefix: '+',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg
              ? { label: 'Total', prefix: '+', amount: k.totalInflows }
              : undefined,
          },
          {
            id: 'ic-outflows',
            label: isAvg ? 'Sorties intercompte / mois' : 'Sorties intercompte',
            value: k.outflows,
            format: 'currency',
            prefix: '-',
            valueClass: 'text-sky-600 dark:text-sky-400',
            secondaryCurrency: isAvg
              ? { label: 'Total', prefix: '-', amount: k.totalOutflows }
              : undefined,
          },
          {
            id: 'ic-net',
            label: isAvg ? 'Solde net intercompte / mois' : 'Solde net intercompte',
            value: k.net,
            format: 'currency',
            valueClass:
              k.net >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: k.totalNet } : undefined,
          },
          {
            id: 'ic-count',
            label: 'Opérations',
            value: k.count,
            format: 'integer',
            valueClass: 'text-slate-900 dark:text-white',
            secondaryText: `${k.inflowCount} entrée(s) · ${k.outflowCount} sortie(s)`,
            link: {
              label: 'Gérer les règles →',
              routerLink: '/settings',
              queryParams: { tab: 'transfers' },
              colorClass: 'text-sky-600 dark:text-sky-400',
            },
          },
        ];
      }
      case 'expenses':
      default: {
        const k = this.kpis();
        return [
          {
            id: 'exp-income',
            label: isAvg ? 'Revenus moyens / mois' : 'Revenus totaux',
            value: k.income,
            format: 'currency',
            valueClass: 'text-emerald-600 dark:text-emerald-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: k.totalIncome } : undefined,
          },
          {
            id: 'exp-expenses',
            label: isAvg ? 'Dépenses moyennes / mois' : 'Dépenses totales',
            value: k.expenses,
            format: 'currency',
            valueClass: 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: k.totalExpenses } : undefined,
          },
          {
            id: 'exp-net',
            label: isAvg ? 'Solde net moyen / mois' : 'Solde net',
            value: k.net,
            format: 'currency',
            valueClass:
              k.net >= 0
                ? 'text-emerald-600 dark:text-emerald-400'
                : 'text-rose-600 dark:text-rose-400',
            secondaryCurrency: isAvg ? { label: 'Total', amount: k.totalNet } : undefined,
          },
          {
            id: 'exp-savings',
            label: 'Taux d’épargne',
            value: k.income > 0 ? k.savingsRate : null,
            format: 'percent',
            digitsInfo: '1.1-1',
            valueClass:
              k.savingsRate >= 0
                ? 'text-indigo-600 dark:text-indigo-400'
                : 'text-rose-600 dark:text-rose-400',
          },
          {
            id: 'exp-cat',
            label: 'Catégorisées',
            value: k.categorizedPct,
            format: 'percent',
            valueClass: 'text-slate-900 dark:text-white',
            link:
              k.categorizedPct < 100
                ? {
                    label: 'Compléter →',
                    routerLink: '/transactions',
                    queryParams: { category: 'uncategorized' },
                    colorClass: 'text-indigo-600 dark:text-indigo-400',
                  }
                : undefined,
          },
        ];
      }
    }
  });

  readonly incomeAccountBreakdown = computed<AccountFlowSummary[]>(() =>
    this.buildAccountBreakdown(this.filteredIncomeTransactions()),
  );

  readonly interAccountAccountBreakdown = computed<AccountFlowSummary[]>(() =>
    this.buildAccountBreakdown(this.filteredInterAccountTransactions()),
  );

  readonly expenseSlices = computed<CategorySlice[]>(() =>
    this.buildCategorySlices(this.periodTransactions().filter((tx) => tx.amount < 0)),
  );

  readonly incomeSlices = computed<CategorySlice[]>(() =>
    this.buildCategorySlices(this.periodIncomeTransactions()),
  );

  readonly interAccountSlices = computed<InterAccountSlice[]>(() => {
    const list = this.periodInterAccountTransactions();
    const divisor = this.amountDivisor();
    const labels = this.interAccountGroupLabelByTxId();
    const grouped = new Map<
      string,
      { inflows: number; outflows: number; volume: number; count: number }
    >();
    let grandVolume = 0;

    for (const tx of list) {
      const label = labels.get(tx.id) ?? this.getInterAccountGroupLabel(tx);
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
  });

  readonly activeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.buildSubcategoryBreakdown(this.periodTransactions().filter((tx) => tx.amount < 0)),
  );

  readonly activeIncomeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.buildSubcategoryBreakdown(this.periodIncomeTransactions()),
  );

  readonly monthlyGroupingLevel = computed<1 | 2>(() =>
    this.chartLevel() === 2 || this.activeLevel1Id() ? 2 : 1,
  );

  readonly monthlyGroupingLabel = computed(() =>
    this.monthlyGroupingLevel() === 1 ? 'niveau 1' : 'niveau 2 / sous-catégories',
  );

  readonly monthlyLabels = computed<string[]>(() =>
    this.extractSortedMonths(this.filteredTransactions()),
  );

  readonly incomeMonthlyLabels = computed<string[]>(() =>
    this.extractSortedMonths(this.filteredIncomeTransactions()),
  );

  readonly interAccountMonthlyLabels = computed<string[]>(() =>
    this.extractSortedMonths(this.filteredInterAccountTransactions()),
  );

  readonly topMerchants = computed<TopMerchant[]>(() =>
    this.buildTopCounterparties(this.filteredTransactions().filter((tx) => tx.amount < 0)),
  );

  readonly topIncomeSources = computed<TopMerchant[]>(() =>
    this.buildTopCounterparties(this.filteredIncomeTransactions()),
  );

  readonly activeFilterBanner = computed(() => {
    const tab = this.activeTab();
    if (tab === 'interaccount') {
      const grp = this.selectedInterAccountGroup();
      if (!grp) return null;
      return {
        prefixLabel: 'Filtre intercompte actif :',
        label: grp,
        dotColor: '#0ea5e9',
        accent: 'sky' as DashboardAccent,
        parentLabel: null,
        showViewTransactions: false,
      };
    }

    const activeCatId = this.selectedCategoryId();
    if (!activeCatId) return null;
    const parentId = this.selectedParentId();
    return {
      prefixLabel: 'Filtre catégorie actif :',
      label: this.categoryLabel(activeCatId),
      dotColor: this.categoryColor(activeCatId),
      accent: (tab === 'income' ? 'emerald' : 'indigo') as DashboardAccent,
      parentLabel: parentId ? this.categoryLabel(parentId) : null,
      showViewTransactions: true,
    };
  });

  readonly activeDonutConfig = computed(() => {
    const tab = this.activeTab();
    const isAvg = this.isMonthlyAverageMode();
    const toDonutItems = (list: CategorySlice[]): DonutSliceItem[] =>
      list.map((s) => ({
        id: s.categoryId,
        name: s.name,
        color: s.color,
        value: s.total,
        count: s.count,
        sharePct: s.sharePct,
      }));

    if (tab === 'interaccount') {
      return {
        title: isAvg ? 'Volume intercompte moyen / mois' : 'Répartition par compte / règle',
        subtitle: 'Volume cumulé (entrées + sorties) · cliquez pour filtrer',
        emptyMessage: 'Aucune transaction intercompte sur cette période.',
        slices: this.interAccountSlices().map((s) => ({
          id: s.key,
          name: s.name,
          color: s.color,
          value: s.totalVolume,
          count: s.count,
          sharePct: s.sharePct,
        })),
        selectedId: this.selectedInterAccountGroup(),
        highlightedParentId: null,
        accent: 'sky' as DashboardAccent,
        amountPrefix: '',
        showLevelToggle: false,
        subcategories: [] as DonutSliceItem[],
        subcategoryParentLabel: null,
      };
    }

    const parentId = this.activeLevel1Id();
    if (tab === 'income') {
      return {
        title: isAvg ? 'Rentrées moyennes / mois par catégorie' : 'Rentrées par catégorie',
        subtitle: 'Cliquez sur une tranche pour filtrer · couleurs personnalisées',
        emptyMessage: 'Aucune rentrée sur cette période.',
        slices: toDonutItems(this.incomeSlices()),
        selectedId: this.selectedCategoryId(),
        highlightedParentId: parentId,
        accent: 'emerald' as DashboardAccent,
        amountPrefix: '+',
        showLevelToggle: true,
        subcategories: toDonutItems(this.activeIncomeSubcategoryBreakdown()),
        subcategoryParentLabel: parentId ? this.categoryLabel(parentId) : null,
      };
    }

    return {
      title: isAvg ? 'Dépenses moyennes / mois par catégorie' : 'Dépenses par catégorie',
      subtitle: 'Cliquez sur une tranche pour filtrer · couleurs personnalisées',
      emptyMessage: 'Aucune dépense sur cette période.',
      slices: toDonutItems(this.expenseSlices()),
      selectedId: this.selectedCategoryId(),
      highlightedParentId: parentId,
      accent: 'indigo' as DashboardAccent,
      amountPrefix: '',
      showLevelToggle: true,
      subcategories: toDonutItems(this.activeSubcategoryBreakdown()),
      subcategoryParentLabel: parentId ? this.categoryLabel(parentId) : null,
    };
  });

  readonly activeMonthlyChartConfig = computed(() => {
    const tab = this.activeTab();
    const isAvg = this.isMonthlyAverageMode();
    const catMap = this.state.categoryMap();
    const groupLevel = this.monthlyGroupingLevel();
    const groupingLabel = this.monthlyGroupingLabel();

    if (tab === 'interaccount') {
      const months = this.interAccountMonthlyLabels();
      const kpi = this.interAccountKpis();
      const inflowsByMonth = new Map<string, number>();
      const outflowsByMonth = new Map<string, number>();

      for (const tx of this.filteredInterAccountTransactions()) {
        const ym = tx.date.slice(0, 7);
        if (tx.amount >= 0) inflowsByMonth.set(ym, (inflowsByMonth.get(ym) ?? 0) + tx.amount);
        else outflowsByMonth.set(ym, (outflowsByMonth.get(ym) ?? 0) + Math.abs(tx.amount));
      }

      const datasets: ChartDataset<'bar' | 'line', number[]>[] = [
        {
          type: 'bar',
          label: 'Entrées intercompte',
          data: months.map((m) => Math.round((inflowsByMonth.get(m) ?? 0) * 100) / 100),
          backgroundColor: '#10b981',
          borderRadius: 4,
          order: 2,
        },
        {
          type: 'bar',
          label: 'Sorties intercompte',
          data: months.map((m) => Math.round((outflowsByMonth.get(m) ?? 0) * 100) / 100),
          backgroundColor: '#0284c7',
          borderRadius: 4,
          order: 2,
        },
      ];

      if (isAvg) {
        if (kpi.inflows > 0) {
          datasets.push(
            buildAverageLineDataset('Moy. entrées / mois', months, kpi.inflows, '#059669'),
          );
        }
        if (kpi.outflows > 0) {
          datasets.push(
            buildAverageLineDataset('Moy. sorties / mois', months, kpi.outflows, '#0369a1'),
          );
        }
      }

      return {
        title: 'Évolution mensuelle des flux intercompte',
        subtitle: 'Entrées vs sorties intercompte par mois',
        emptyMessage: 'Aucune donnée mensuelle sur cette période.',
        labels: months,
        datasets,
        stacked: false,
      };
    }

    if (tab === 'income') {
      const months = this.incomeMonthlyLabels();
      const kpi = this.incomeKpis();
      const datasets: ChartDataset<'bar' | 'line', number[]>[] = [
        ...buildCategoryMonthlyBarDatasets(
          this.filteredIncomeTransactions(),
          months,
          catMap,
          groupLevel,
          'income',
          '#10b981',
        ),
        ...(isAvg && kpi.income > 0
          ? [
              buildAverageLineDataset(
                'Moy. rentrées / mois',
                months,
                kpi.income,
                '#059669',
                'avg-income-line',
              ),
            ]
          : []),
      ];

      return {
        title: 'Évolution mensuelle des rentrées',
        subtitle: isAvg
          ? `Barres empilées (${groupingLabel}) par catégorie + moyenne mensuelle en pointillés`
          : `Barres empilées (${groupingLabel}) aux couleurs des catégories`,
        emptyMessage: 'Aucune rentrée mensuelle sur cette période.',
        labels: months,
        datasets,
        stacked: true,
      };
    }

    const months = this.monthlyLabels();
    const txs = this.filteredTransactions();
    const kpi = this.kpis();
    const incomeByMonth = new Map<string, number>();
    const expenseTxs: Transaction[] = [];

    for (const tx of txs) {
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
    const incomeDataset: ChartDataset<'line', number[]> = {
      type: 'line',
      label: 'Revenus',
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

    const avgLineDatasets: ChartDataset<'line', number[]>[] = isAvg
      ? [
          buildAverageLineDataset(
            'Moy. dépenses / mois',
            months,
            kpi.expenses,
            '#f43f5e',
            'avg-expenses-line',
          ),
          ...(kpi.income > 0
            ? [
                buildAverageLineDataset(
                  'Moy. revenus / mois',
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
      title: 'Évolution mensuelle des dépenses & revenus',
      subtitle: isAvg
        ? `Barres empilées (${groupingLabel}) aux couleurs des catégories + moyennes mensuelles en pointillés`
        : `Barres empilées (${groupingLabel}) aux couleurs des catégories + courbe verte des revenus`,
      emptyMessage: 'Aucune donnée mensuelle sur cette période.',
      labels: months,
      datasets: [...barDatasets, incomeDataset, ...avgLineDatasets],
      stacked: true,
    };
  });

  readonly activeTopCounterpartiesConfig = computed(() => {
    const isAvg = this.isMonthlyAverageMode();
    const catId = this.selectedCategoryId();
    const categoryLabel = catId ? this.categoryLabel(catId) : null;

    if (this.activeTab() === 'income') {
      return {
        title: 'Top 10 des sources de rentrées',
        subtitle: isAvg
          ? 'Classées par rentrée moyenne mensuelle sur la dernière année'
          : 'Classées par montant total reçu sur la période sélectionnée',
        categoryLabel,
        emptyMessage: 'Aucune rentrée à classer pour ce filtre.',
        items: this.topIncomeSources(),
        accent: 'emerald' as DashboardAccent,
        barColor: catId ? this.categoryColor(catId) : '#10b981',
        amountPrefix: '+',
        linkLabel: 'Voir les rentrées →',
        linkQueryParams: { category: 'all', min: '0.01' } as Record<string, string>,
        ibanGroupTooltip: 'Rentrées cumulées sur plusieurs IBAN regroupés',
      };
    }

    return {
      title: 'Top 10 des commerçants',
      subtitle: isAvg
        ? 'Classés par dépense moyenne mensuelle sur la dernière année'
        : 'Classés par montant total dépensé sur la période sélectionnée',
      categoryLabel,
      emptyMessage: 'Aucune dépense à classer pour ce filtre.',
      items: this.topMerchants(),
      accent: 'indigo' as DashboardAccent,
      barColor: catId ? this.categoryColor(catId) : '#6366f1',
      amountPrefix: '',
      linkLabel: 'Toutes les transactions →',
      linkQueryParams: { category: 'all' } as Record<string, string>,
      ibanGroupTooltip: 'Dépenses cumulées sur plusieurs IBAN regroupés',
    };
  });

  constructor() {
    effect(() => {
      const txs = this.state.transactions();
      if (!this.initializedYearFromData && txs.length > 0) {
        this.initializedYearFromData = true;
        const latestDate = txs.reduce((max, tx) => (tx.date > max ? tx.date : max), txs[0].date);
        const latestYear = Number(latestDate.slice(0, 4));
        const latestMonth = Number(latestDate.slice(5, 7));
        if (Number.isFinite(latestYear)) {
          this.selectedYear.set(latestYear);
          if (Number.isFinite(latestMonth) && latestMonth >= 1 && latestMonth <= 12) {
            this.selectedQuarter.set(Math.floor((latestMonth - 1) / 3) + 1);
          }
          this.selectedMonth.set(latestDate.slice(0, 7));
          this.customFrom.set(`${latestYear}-01-01`);
          this.customTo.set(latestDate);
        }
      }
    });
  }

  navigatePeriod(delta: -1 | 1): void {
    switch (this.periodMode()) {
      case 'year': {
        const nextYear = this.selectedYear() + delta;
        this.selectedYear.set(nextYear);
        const monthPart = this.selectedMonth().slice(5, 7) || '01';
        this.selectedMonth.set(`${nextYear}-${monthPart}`);
        break;
      }
      case 'quarter': {
        let nextQuarter = this.selectedQuarter() + delta;
        let nextYear = this.selectedYear();
        if (nextQuarter < 1) {
          nextQuarter = 4;
          nextYear -= 1;
        } else if (nextQuarter > 4) {
          nextQuarter = 1;
          nextYear += 1;
        }
        this.selectedQuarter.set(nextQuarter);
        this.selectedYear.set(nextYear);
        const startMonth = String((nextQuarter - 1) * 3 + 1).padStart(2, '0');
        this.selectedMonth.set(`${nextYear}-${startMonth}`);
        break;
      }
      case 'month': {
        const shifted = shiftYearMonth(this.selectedMonth(), delta);
        if (!shifted) return;
        this.selectedMonth.set(shifted.ym);
        this.selectedYear.set(shifted.year);
        this.selectedQuarter.set(Math.floor((shifted.month - 1) / 3) + 1);
        break;
      }
      case 'last12m_avg': {
        const shifted = shiftYearMonth(this.rollingAnchorMonth(), delta);
        if (shifted) this.rollingAnchorMonth.set(shifted.ym);
        break;
      }
      case 'custom': {
        const from = this.customFrom();
        const to = this.customTo();
        if (!/^\d{4}-\d{2}-\d{2}$/.test(from) || !/^\d{4}-\d{2}-\d{2}$/.test(to)) return;
        const fromMs = Date.parse(`${from}T00:00:00Z`);
        const toMs = Date.parse(`${to}T00:00:00Z`);
        const dayMs = 86_400_000;
        const spanDays = Math.max(1, Math.round(Math.abs(toMs - fromMs) / dayMs) + 1);
        const offsetMs = delta * spanDays * dayMs;
        this.customFrom.set(new Date(fromMs + offsetMs).toISOString().slice(0, 10));
        this.customTo.set(new Date(toMs + offsetMs).toISOString().slice(0, 10));
        break;
      }
      default:
        break;
    }
  }

  switchTab(tab: DashboardTab): void {
    if (this.activeTab() === tab) return;
    this.activeTab.set(tab);
    this.selectedCategoryId.set(null);
    this.selectedInterAccountGroup.set(null);
  }

  toggleCategorySlice(categoryId: string): void {
    this.selectedCategoryId.update((curr) => (curr === categoryId ? null : categoryId));
  }

  toggleInterAccountSlice(groupKey: string): void {
    this.selectedInterAccountGroup.update((curr) => (curr === groupKey ? null : groupKey));
  }

  onDonutSliceSelected(id: string): void {
    if (this.activeTab() === 'interaccount') {
      this.toggleInterAccountSlice(id);
    } else {
      this.toggleCategorySlice(id);
    }
  }

  onSelectParentFilter(): void {
    const parentId = this.selectedParentId();
    if (parentId) this.selectedCategoryId.set(parentId);
  }

  onOpenFilteredTransactions(): void {
    const activeCatId = this.selectedCategoryId();
    if (activeCatId) this.openTransactionsForCategory(activeCatId);
  }

  clearActiveTabFilter(): void {
    if (this.activeTab() === 'interaccount') {
      this.selectedInterAccountGroup.set(null);
    } else {
      this.selectedCategoryId.set(null);
    }
  }

  getInterAccountGroupLabel(tx: Transaction): string {
    const matchedRule = this.engine.findMatchingInterAccountRule(tx, this.state.rules());
    if (matchedRule?.label?.trim()) return matchedRule.label.trim();
    const ibanGroup = this.state.getIbanGroupForIban(tx.counterpartyIban);
    if (ibanGroup?.name) return ibanGroup.name;
    return (
      tx.merchantName?.trim() ||
      tx.counterpartyName?.trim() ||
      tx.counterpartyIban?.trim() ||
      'Autre intercompte'
    );
  }

  categoryLabel(categoryId: string): string {
    return this.state.getCategoryFullLabel(categoryId, 'Non catégorisé');
  }

  categoryColor(categoryId: string): string {
    return this.state.getCategoryColor(categoryId, '#94a3b8');
  }

  openTransactionDetail(tx: Transaction): void {
    this.detailTransaction.set(tx);
  }

  closeTransactionDetail(): void {
    this.detailTransaction.set(null);
  }

  openTransactionsForCategory(categoryId: string): void {
    void this.router.navigate(['/transactions'], {
      queryParams: { category: categoryId },
    });
  }

  // --- Méthodes internes de calcul ---
  private matchesSelectedPeriod(
    tx: Transaction,
    mode: PeriodMode,
    rollingWin: RollingYearWindow | null,
  ): boolean {
    switch (mode) {
      case 'all':
      default:
        return true;
      case 'year':
        return tx.date.startsWith(String(this.selectedYear()));
      case 'last12m_avg':
        return rollingWin !== null && tx.date >= rollingWin.from && tx.date <= rollingWin.to;
      case 'month':
        return tx.date.startsWith(this.selectedMonth());
      case 'quarter': {
        const y = Number(tx.date.slice(0, 4));
        const m = Number(tx.date.slice(5, 7));
        return y === this.selectedYear() && Math.floor((m - 1) / 3) + 1 === this.selectedQuarter();
      }
      case 'custom':
        return (
          (!this.customFrom() || tx.date >= this.customFrom()) &&
          (!this.customTo() || tx.date <= this.customTo())
        );
    }
  }

  private filterBySelectedCategory(list: Transaction[]): Transaction[] {
    const catId = this.selectedCategoryId();
    if (!catId) return list;

    const categories = this.state.rules().categories;
    if (catId === UNCATEGORIZED_ID) {
      const validIds = new Set(categories.map((c) => c.id));
      return list.filter((tx) => !tx.categoryId || !validIds.has(tx.categoryId));
    }

    const matchingIds = getCategoryAndDescendantIds(catId, categories);
    return list.filter((tx) => tx.categoryId !== undefined && matchingIds.has(tx.categoryId));
  }

  private buildAccountBreakdown(list: Transaction[]): AccountFlowSummary[] {
    const byAccount = new Map<string, AccountFlowSummary>();
    const tagMap = this.fileTagByTxId();
    for (const tx of list) {
      accumulateAccountSummary(byAccount, tx, tagMap.get(tx.id) ?? null);
    }
    return finalizeAccountSummaries(byAccount, this.amountDivisor());
  }

  private buildCategorySlices(list: Transaction[]): CategorySlice[] {
    const catMap = this.state.categoryMap();
    const level = this.chartLevel();
    const divisor = this.amountDivisor();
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
            ? 'Non catégorisé'
            : level === 2
              ? getCategoryFullLabel(categoryId, catMap)
              : (catMap.get(categoryId)?.name ?? 'Non catégorisé'),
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

  private buildSubcategoryBreakdown(list: Transaction[]): CategorySlice[] {
    if (this.chartLevel() !== 1) return [];
    const parentId = this.activeLevel1Id();
    if (!parentId) return [];

    const categories = this.state.rules().categories;
    const catMap = this.state.categoryMap();
    const divisor = this.amountDivisor();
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
        const fullLabel = getCategoryFullLabel(cid, catMap, 'Autre');
        const relativeLabel =
          parentPrefix && fullLabel.startsWith(parentPrefix)
            ? fullLabel.slice(parentPrefix.length)
            : (cat?.name ?? 'Autre');
        return {
          categoryId: cid,
          name: cid === parentId ? `${cat?.name ?? 'Catégorie'} (général)` : relativeLabel,
          color: getCategoryEffectiveColor(cid, catMap, '#94a3b8'),
          total: Math.round((data.total / divisor) * 100) / 100,
          count: data.count,
          sharePct: parentTotal > 0 ? (data.total / parentTotal) * 100 : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }

  private extractSortedMonths(list: Transaction[]): string[] {
    const months = new Set<string>();
    for (const tx of list) months.add(tx.date.slice(0, 7));
    return Array.from(months).sort();
  }

  private buildTopCounterparties(list: Transaction[]): TopMerchant[] {
    const divisor = this.amountDivisor();
    const byMerchant = new Map<string, { total: number; count: number; ibanGroupCount?: number }>();

    for (const tx of list) {
      const ibanGroup = this.state.getIbanGroupForIban(tx.counterpartyIban);
      const name =
        ibanGroup?.name || tx.merchantName?.trim() || tx.counterpartyName?.trim() || 'Inconnu';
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
}
