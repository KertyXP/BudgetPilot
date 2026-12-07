import { ChangeDetectionStrategy, Component, computed, effect, inject, signal } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { ThemeService } from '../../core/services/theme.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  FileTag,
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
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
import { DashboardAnalyticsService, PeriodFilterCriteria } from './dashboard-analytics.service';
import {
  AccountFlowSummary,
  CategorySlice,
  DashboardAccent,
  DashboardKpiCard,
  DashboardTab,
  DonutSliceItem,
  InterAccountSlice,
  PeriodMode,
  RollingYearWindow,
  TopMerchant,
  computeRollingMonthWindow,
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
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly analytics = inject(DashboardAnalyticsService);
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
        /^\d{4}-\d{2}-\d{2}$/.test(this.customFrom()) &&
        /^\d{4}-\d{2}-\d{2}$/.test(this.customTo())
      );
    }
    return false;
  });

  readonly selectedMonthShortLabel = computed<string>(() =>
    formatYearMonthShort(this.selectedMonth()),
  );

  readonly fileTagByTxId = computed<Map<string, FileTag>>(() => {
    if (this.state.fileTagByTxId) {
      return this.state.fileTagByTxId();
    }
    const map = new Map<string, FileTag>();
    for (const tx of this.state.transactions()) {
      const tag = this.state.getTransactionFileTag(tx);
      if (tag) map.set(tx.id, tag);
    }
    return map;
  });

  private readonly periodCriteria = computed<PeriodFilterCriteria>(() => {
    const mode = this.periodMode();
    return {
      mode,
      selectedYear: this.selectedYear(),
      selectedQuarter: this.selectedQuarter(),
      selectedMonth: this.selectedMonth(),
      customFrom: this.customFrom(),
      customTo: this.customTo(),
      rollingWin: mode === 'last12m_avg' ? this.rollingYearWindow() : null,
    };
  });

  /** Active transactions (excluding inter-account) filtered by period, sorted by descending date */
  readonly periodTransactions = computed<Transaction[]>(() => {
    const criteria = this.periodCriteria();
    return this.state
      .activeTransactions()
      .filter((tx) => this.analytics.matchesPeriod(tx, criteria))
      .sort(compareTransactionsByDateDesc);
  });

  readonly periodExpenseCount = computed<number>(
    () => this.periodTransactions().filter((tx) => tx.amount < 0).length,
  );

  readonly periodIncomeTransactions = computed<Transaction[]>(() =>
    this.periodTransactions().filter((tx) => tx.amount > 0),
  );

  readonly periodInterAccountTransactions = computed<Transaction[]>(() => {
    const criteria = this.periodCriteria();
    return this.state
      .interAccountTransactions()
      .filter((tx) => this.analytics.matchesPeriod(tx, criteria))
      .sort(compareTransactionsByDateDesc);
  });

  readonly dashboardTabs = computed<DashboardTabDescriptor[]>(() => [
    {
      id: 'expenses',
      label: 'Expenses',
      count: this.periodExpenseCount(),
      activeTabClass:
        'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400',
      activeBadgeClass: 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300',
    },
    {
      id: 'income',
      label: 'Income',
      count: this.periodIncomeTransactions().length,
      activeTabClass:
        'border-emerald-600 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400',
      activeBadgeClass:
        'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300',
    },
    {
      id: 'interaccount',
      label: 'Inter-account',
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
    this.analytics.filterByCategory(
      this.periodTransactions(),
      this.selectedCategoryId(),
      this.state.rules().categories,
      this.state.categoryMap(),
    ),
  );

  readonly filteredIncomeTransactions = computed<Transaction[]>(() =>
    this.analytics.filterByCategory(
      this.periodIncomeTransactions(),
      this.selectedCategoryId(),
      this.state.rules().categories,
      this.state.categoryMap(),
    ),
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

  readonly kpis = computed(() =>
    this.analytics.computeExpenseKpis(
      this.filteredTransactions(),
      this.amountDivisor(),
      this.state.categoryMap(),
    ),
  );

  readonly incomeKpis = computed(() =>
    this.analytics.computeIncomeKpis(
      this.filteredIncomeTransactions(),
      this.amountDivisor(),
      this.state.categoryMap(),
    ),
  );

  readonly interAccountKpis = computed(() =>
    this.analytics.computeInterAccountKpis(
      this.filteredInterAccountTransactions(),
      this.amountDivisor(),
    ),
  );

  readonly activeKpiCards = computed<DashboardKpiCard[]>(() =>
    this.analytics.buildKpiCards(
      this.activeTab(),
      this.isMonthlyAverageMode(),
      this.kpis(),
      this.incomeKpis(),
      this.interAccountKpis(),
    ),
  );

  readonly incomeAccountBreakdown = computed<AccountFlowSummary[]>(() =>
    this.analytics.buildAccountBreakdown(
      this.filteredIncomeTransactions(),
      this.fileTagByTxId(),
      this.amountDivisor(),
    ),
  );

  readonly interAccountAccountBreakdown = computed<AccountFlowSummary[]>(() =>
    this.analytics.buildAccountBreakdown(
      this.filteredInterAccountTransactions(),
      this.fileTagByTxId(),
      this.amountDivisor(),
    ),
  );

  readonly expenseSlices = computed<CategorySlice[]>(() =>
    this.analytics.buildCategorySlices(
      this.periodTransactions().filter((tx) => tx.amount < 0),
      this.state.categoryMap(),
      this.chartLevel(),
      this.amountDivisor(),
    ),
  );

  readonly incomeSlices = computed<CategorySlice[]>(() =>
    this.analytics.buildCategorySlices(
      this.periodIncomeTransactions(),
      this.state.categoryMap(),
      this.chartLevel(),
      this.amountDivisor(),
    ),
  );

  readonly interAccountSlices = computed<InterAccountSlice[]>(() =>
    this.analytics.buildInterAccountSlices(
      this.periodInterAccountTransactions(),
      this.interAccountGroupLabelByTxId(),
      this.amountDivisor(),
    ),
  );

  readonly activeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.analytics.buildSubcategoryBreakdown(
      this.periodTransactions().filter((tx) => tx.amount < 0),
      this.activeLevel1Id(),
      this.chartLevel(),
      this.state.rules().categories,
      this.state.categoryMap(),
      this.amountDivisor(),
    ),
  );

  readonly activeIncomeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.analytics.buildSubcategoryBreakdown(
      this.periodIncomeTransactions(),
      this.activeLevel1Id(),
      this.chartLevel(),
      this.state.rules().categories,
      this.state.categoryMap(),
      this.amountDivisor(),
    ),
  );

  readonly monthlyGroupingLevel = computed<1 | 2>(() =>
    this.chartLevel() === 2 || this.activeLevel1Id() ? 2 : 1,
  );

  readonly monthlyGroupingLabel = computed(() =>
    this.monthlyGroupingLevel() === 1 ? 'level 1' : 'level 2 / subcategories',
  );

  readonly monthlyLabels = computed<string[]>(() =>
    this.analytics.extractSortedMonths(this.filteredTransactions()),
  );

  readonly incomeMonthlyLabels = computed<string[]>(() =>
    this.analytics.extractSortedMonths(this.filteredIncomeTransactions()),
  );

  readonly interAccountMonthlyLabels = computed<string[]>(() =>
    this.analytics.extractSortedMonths(this.filteredInterAccountTransactions()),
  );

  readonly topMerchants = computed<TopMerchant[]>(() =>
    this.analytics.buildTopCounterparties(
      this.filteredTransactions().filter((tx) => tx.amount < 0),
      this.amountDivisor(),
      (iban) => this.state.getIbanGroupForIban(iban),
    ),
  );

  readonly topIncomeSources = computed<TopMerchant[]>(() =>
    this.analytics.buildTopCounterparties(
      this.filteredIncomeTransactions(),
      this.amountDivisor(),
      (iban) => this.state.getIbanGroupForIban(iban),
    ),
  );

  readonly activeFilterBanner = computed(() => {
    const tab = this.activeTab();
    if (tab === 'interaccount') {
      const grp = this.selectedInterAccountGroup();
      if (!grp) return null;
      return {
        prefixLabel: 'Active inter-account filter:',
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
      prefixLabel: 'Active category filter:',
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
        title: isAvg ? 'Avg. Monthly Inter-account Volume' : 'Breakdown by Account / Rule',
        subtitle: 'Combined volume (inflows + outflows) · click to filter',
        emptyMessage: 'No inter-account transactions in this period.',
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
    const isIncome = tab === 'income';
    return {
      title: isIncome
        ? isAvg
          ? 'Avg. Monthly Income by Category'
          : 'Income by Category'
        : isAvg
          ? 'Avg. Monthly Expenses by Category'
          : 'Expenses by Category',
      subtitle: 'Click a slice to filter · custom colors',
      emptyMessage: isIncome ? 'No income in this period.' : 'No expenses in this period.',
      slices: toDonutItems(isIncome ? this.incomeSlices() : this.expenseSlices()),
      selectedId: this.selectedCategoryId(),
      highlightedParentId: parentId,
      accent: (isIncome ? 'emerald' : 'indigo') as DashboardAccent,
      amountPrefix: isIncome ? '+' : '',
      showLevelToggle: true,
      subcategories: toDonutItems(
        isIncome ? this.activeIncomeSubcategoryBreakdown() : this.activeSubcategoryBreakdown(),
      ),
      subcategoryParentLabel: parentId ? this.categoryLabel(parentId) : null,
    };
  });

  readonly activeMonthlyChartConfig = computed(() =>
    this.analytics.buildMonthlyChartConfig({
      tab: this.activeTab(),
      isAvg: this.isMonthlyAverageMode(),
      catMap: this.state.categoryMap(),
      groupLevel: this.monthlyGroupingLevel(),
      groupingLabel: this.monthlyGroupingLabel(),
      expenseMonths: this.monthlyLabels(),
      incomeMonths: this.incomeMonthlyLabels(),
      interAccountMonths: this.interAccountMonthlyLabels(),
      filteredTransactions: this.filteredTransactions(),
      filteredIncomeTransactions: this.filteredIncomeTransactions(),
      filteredInterAccountTransactions: this.filteredInterAccountTransactions(),
      kpis: this.kpis(),
      incomeKpis: this.incomeKpis(),
      interAccountKpis: this.interAccountKpis(),
    }),
  );

  readonly activeTopCounterpartiesConfig = computed(() => {
    const isAvg = this.isMonthlyAverageMode();
    const catId = this.selectedCategoryId();
    const categoryLabel = catId ? this.categoryLabel(catId) : null;

    if (this.activeTab() === 'income') {
      return {
        title: 'Top 10 Income Sources',
        subtitle: isAvg
          ? 'Ranked by average monthly income over the past year'
          : 'Ranked by total amount received in the selected period',
        categoryLabel,
        emptyMessage: 'No income to rank for this filter.',
        items: this.topIncomeSources(),
        accent: 'emerald' as DashboardAccent,
        barColor: catId ? this.categoryColor(catId) : '#10b981',
        amountPrefix: '+',
        linkLabel: 'View income →',
        linkQueryParams: { category: 'all', min: '0.01' } as Record<string, string>,
        ibanGroupTooltip: 'Combined income across multiple grouped IBANs',
      };
    }

    return {
      title: 'Top 10 Merchants',
      subtitle: isAvg
        ? 'Ranked by average monthly spend over the past year'
        : 'Ranked by total amount spent in the selected period',
      categoryLabel,
      emptyMessage: 'No expenses to rank for this filter.',
      items: this.topMerchants(),
      accent: 'indigo' as DashboardAccent,
      barColor: catId ? this.categoryColor(catId) : '#6366f1',
      amountPrefix: '',
      linkLabel: 'All transactions →',
      linkQueryParams: { category: 'all' } as Record<string, string>,
      ibanGroupTooltip: 'Combined spending across multiple grouped IBANs',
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
      'Other inter-account'
    );
  }

  categoryLabel(categoryId: string): string {
    return this.state.getCategoryFullLabel(categoryId, 'Uncategorized');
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
}
