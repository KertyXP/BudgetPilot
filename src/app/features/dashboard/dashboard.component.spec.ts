import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { normalizeIban } from '../../core/services/categorization-engine.service';
import { ThemeService } from '../../core/services/theme.service';
import {
  Category,
  IbanGroup,
  RulesConfig,
  Transaction,
  createDefaultRulesConfig,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
} from '../../models';
import {
  DashboardComponent,
  computeRollingMonthWindow,
  computeRollingYearWindow,
} from './dashboard.component';

describe('DashboardComponent - moyenne mensuelle sur la dernière année', () => {
  it('calcule une fenêtre glissante exacte de 12 mois avec diviseur = 12 quand l’historique dépasse 1 an', () => {
    const win = computeRollingYearWindow(['2024-06-01', '2025-11-25', '2025-11-26', '2026-11-25']);
    expect(win).toEqual({
      from: '2025-11-26',
      to: '2026-11-25',
      monthsDivisor: 12,
    });
  });

  it('gère les fins de mois et années bissextiles pour la fenêtre glissante', () => {
    expect(computeRollingYearWindow(['2025-01-01', '2026-12-31'])).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
      monthsDivisor: 12,
    });

    expect(computeRollingYearWindow(['2023-01-01', '2024-02-29'])).toEqual({
      from: '2023-03-01',
      to: '2024-02-29',
      monthsDivisor: 12,
    });
  });

  it('adapte le diviseur au nombre de mois couverts lorsque l’historique est inférieur à 1 an', () => {
    const win = computeRollingYearWindow(['2026-06-10', '2026-09-15', '2026-11-25']);
    expect(win).toEqual({
      from: '2025-11-26',
      to: '2026-11-25',
      monthsDivisor: 6,
    });
  });

  it('divise KPIs, tranches de catégories, sous-catégories et top commerçants par 12 sans altérer les pourcentages', () => {
    const rules = signal<RulesConfig>(createDefaultRulesConfig());
    const activeTransactions = signal<Transaction[]>([
      // Hors fenêtre (> 1 an avant 2026-11-25) -> doit être exclu
      {
        id: 'old_tx',
        date: '2025-11-25',
        amount: -9999,
        currency: 'EUR',
        counterpartyName: 'ANCIEN',
        details: 'Trop ancien',
        categoryId: 'alimentation-courses',
      },
      // Dans la fenêtre [2025-11-26 .. 2026-11-25]
      {
        id: 'tx_income',
        date: '2026-01-15',
        amount: 36000,
        currency: 'EUR',
        counterpartyName: 'EMPLOYEUR',
        details: 'Salaires cumulés',
        categoryId: 'revenus-salaire',
      },
      {
        id: 'tx_courses',
        date: '2026-05-10',
        amount: -6000,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        merchantName: 'Delhaize',
        details: 'Courses',
        categoryId: 'alimentation-courses',
      },
      {
        id: 'tx_resto',
        date: '2026-08-20',
        amount: -1200,
        currency: 'EUR',
        counterpartyName: 'RESTO',
        merchantName: 'Le Bistro',
        details: 'Restaurant',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 'tx_loyer',
        date: '2026-11-25',
        amount: -12000,
        currency: 'EUR',
        counterpartyName: 'BAILLEUR',
        merchantName: 'Bailleur',
        details: 'Loyer',
        categoryId: 'frais-fixes-credit-habitation',
      },
    ]);

    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) {
        map.set(c.id, c);
      }
      return map;
    });

    const mockState = {
      transactions: activeTransactions.asReadonly(),
      activeTransactions: activeTransactions.asReadonly(),
      interAccountTransactions: signal<Transaction[]>([]).asReadonly(),
      interAccountCount: signal(0).asReadonly(),
      rules: rules.asReadonly(),
      categoryMap,
      getIbanGroupForIban: (iban?: string | null): IbanGroup | null => {
        const norm = normalizeIban(iban);
        if (!norm) return null;
        return (
          (rules().ibanGroups ?? []).find((g) => g.ibans.some((i) => normalizeIban(i) === norm)) ??
          null
        );
      },
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
    };

    const mockTheme = {
      isDark: signal(false).asReadonly(),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ThemeService, useValue: mockTheme },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new DashboardComponent());
    component.rollingAnchorMonth.set('2026-12');
    component.periodMode.set('last12m_avg');

    expect(component.isMonthlyAverageMode()).toBe(true);
    expect(component.amountDivisor()).toBe(12);
    // La transaction du 2025-11-25 est exclue de la fenêtre [2025-11-26 .. 2026-11-25]
    // et les transactions restantes sont triées par date décroissante
    expect(component.periodTransactions().map((t) => t.id)).toEqual([
      'tx_loyer',
      'tx_resto',
      'tx_courses',
      'tx_income',
    ]);

    // KPIs mensuels moyens (36000 / 12 = 3000 ; 19200 / 12 = 1600 ; net = 1400)
    const kpis = component.kpis();
    expect(kpis.income).toBeCloseTo(3000, 2);
    expect(kpis.expenses).toBeCloseTo(1600, 2);
    expect(kpis.net).toBeCloseTo(1400, 2);
    expect(kpis.totalIncome).toBe(36000);
    expect(kpis.totalExpenses).toBe(19200);
    expect(kpis.totalNet).toBe(16800);
    expect(kpis.savingsRate).toBeCloseTo(((36000 - 19200) / 36000) * 100, 4);

    // Tranches Donut niveau 1 : Frais fixes = 12000/12 = 1000, Alimentation = 7200/12 = 600
    const slices = component.expenseSlices();
    expect(slices.map((s) => ({ id: s.categoryId, total: s.total }))).toEqual([
      { id: 'frais-fixes', total: 1000 },
      { id: 'alimentation-boissons', total: 600 },
    ]);
    expect(slices[0].sharePct).toBeCloseTo((12000 / 19200) * 100, 4);

    // Sous-catégories d'Alimentation : Courses = 6000/12 = 500, Restaurants = 1200/12 = 100
    component.selectedCategoryId.set('alimentation-boissons');
    const subs = component.activeSubcategoryBreakdown();
    expect(subs.map((s) => ({ id: s.categoryId, total: s.total }))).toEqual([
      { id: 'alimentation-courses', total: 500 },
      { id: 'alimentation-restaurants', total: 100 },
    ]);

    // Même lorsqu'on filtre une catégorie ponctuelle, le diviseur reste 12
    expect(component.kpis().expenses).toBeCloseTo(600, 2);

    // Top commerçants filtrés sur Alimentation : Delhaize = 500 €/mois, Le Bistro = 100 €/mois
    const merchants = component.topMerchants();
    expect(merchants.map((m) => ({ name: m.name, total: m.total }))).toEqual([
      { name: 'Delhaize', total: 500 },
      { name: 'Le Bistro', total: 100 },
    ]);
  });

  it('cumule dans Top 10 des commerçants les dépenses de plusieurs IBAN appartenant au même groupe d’IBAN', () => {
    const rules = signal<RulesConfig>({
      ...createDefaultRulesConfig(),
      ibanGroups: [
        {
          id: 'grp_bistro',
          name: 'Le Bistro',
          ibans: ['BE11111111111111', 'BE22222222222222'],
        },
      ],
    });
    const activeTransactions = signal<Transaction[]>([
      {
        id: 't1',
        date: '2026-03-10',
        amount: -60,
        currency: 'EUR',
        counterpartyIban: 'BE11 1111 1111 1111',
        counterpartyName: 'LE BISTRO OLD',
        details: 'Dîner',
        categoryId: 'alimentation-restaurants',
      },
      {
        id: 't2',
        date: '2026-06-15',
        amount: -90,
        currency: 'EUR',
        counterpartyIban: 'BE22 2222 2222 2222',
        counterpartyName: 'LE BISTRO NEW SRL',
        details: 'Dîner',
        categoryId: 'alimentation-restaurants',
      },
    ]);

    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const mockState = {
      transactions: activeTransactions.asReadonly(),
      activeTransactions: activeTransactions.asReadonly(),
      interAccountTransactions: signal<Transaction[]>([]).asReadonly(),
      interAccountCount: signal(0).asReadonly(),
      rules: rules.asReadonly(),
      categoryMap,
      getIbanGroupForIban: (iban?: string | null): IbanGroup | null => {
        const norm = normalizeIban(iban);
        if (!norm) return null;
        return (
          (rules().ibanGroups ?? []).find((g) => g.ibans.some((i) => normalizeIban(i) === norm)) ??
          null
        );
      },
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ThemeService, useValue: { isDark: signal(false).asReadonly() } },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new DashboardComponent());
    component.periodMode.set('all');

    const merchants = component.topMerchants();
    expect(merchants).toEqual([
      {
        name: 'Le Bistro',
        total: 150,
        count: 2,
        sharePct: 100,
        ibanGroupCount: 2,
      },
    ]);
  });

  it('gère les 3 onglets du tableau de bord (Dépenses, Rentrées, Intercomptes) et leurs filtres dédiés', () => {
    const rules = signal<RulesConfig>({
      ...createDefaultRulesConfig(),
      ignoredTransferRules: [
        {
          id: 'ign_epargne',
          label: 'Compte épargne',
          destination: 'BE99000000000099',
          bidirectional: true,
          enabled: true,
        },
      ],
    });

    const allTransactions = signal<Transaction[]>([
      {
        id: 'exp_1',
        date: '2026-04-10',
        amount: -120,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        merchantName: 'Delhaize',
        details: 'Courses',
        categoryId: 'alimentation-courses',
      },
      {
        id: 'inc_1',
        date: '2026-04-01',
        amount: 3000,
        currency: 'EUR',
        counterpartyName: 'EMPLOYEUR SA',
        merchantName: 'Employeur SA',
        details: 'Salaire avril',
        categoryId: 'revenus-salaire',
      },
      {
        id: 'inc_2',
        date: '2026-04-15',
        amount: 200,
        currency: 'EUR',
        counterpartyName: 'MUTUELLE',
        merchantName: 'Mutuelle',
        details: 'Remboursement soins',
        categoryId: 'revenus-remboursements',
      },
      {
        id: 'ic_out',
        date: '2026-04-05',
        amount: -500,
        currency: 'EUR',
        accountIban: 'BE10000000000001',
        counterpartyIban: 'BE99000000000099',
        counterpartyName: 'EPARGNE PERSO',
        details: 'Virement vers épargne',
        ignoredTransfer: true,
      },
      {
        id: 'ic_in',
        date: '2026-04-20',
        amount: 150,
        currency: 'EUR',
        accountIban: 'BE10000000000001',
        counterpartyIban: 'BE99000000000099',
        counterpartyName: 'EPARGNE PERSO',
        details: 'Retour depuis épargne',
        ignoredTransfer: true,
      },
    ]);

    const activeTransactions = computed(() =>
      allTransactions().filter((tx) => !tx.ignoredTransfer),
    );
    const interAccountTransactions = computed(() =>
      allTransactions().filter((tx) => Boolean(tx.ignoredTransfer)),
    );

    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const mockState = {
      transactions: allTransactions.asReadonly(),
      activeTransactions,
      interAccountTransactions,
      interAccountCount: computed(() => interAccountTransactions().length),
      rules: rules.asReadonly(),
      categoryMap,
      getIbanGroupForIban: () => null,
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ThemeService, useValue: { isDark: signal(false).asReadonly() } },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new DashboardComponent());
    component.periodMode.set('all');

    // Onglet par défaut : Dépenses
    expect(component.activeTab()).toBe('expenses');
    expect(component.kpis().expenses).toBe(120);
    expect(component.kpis().income).toBe(3200);
    expect(component.expenseSlices().map((s) => s.categoryId)).toEqual(['alimentation-boissons']);

    // Onglet Rentrées
    component.switchTab('income');
    expect(component.activeTab()).toBe('income');
    expect(component.incomeKpis().income).toBe(3200);
    expect(component.incomeKpis().count).toBe(2);
    expect(component.incomeKpis().avgPerTx).toBe(1600);
    expect(component.incomeSlices().map((s) => ({ id: s.categoryId, total: s.total }))).toEqual([
      { id: 'revenus', total: 3200 },
    ]);
    expect(component.topIncomeSources().map((m) => ({ name: m.name, total: m.total }))).toEqual([
      { name: 'Employeur SA', total: 3000 },
      { name: 'Mutuelle', total: 200 },
    ]);

    // Filtrage sur une sous-catégorie de rentrées
    component.selectedCategoryId.set('revenus');
    expect(component.activeIncomeSubcategoryBreakdown().map((s) => s.categoryId)).toEqual([
      'revenus-salaire',
      'revenus-remboursements',
    ]);
    component.toggleCategorySlice('revenus-remboursements');
    expect(component.incomeKpis().income).toBe(200);

    // Bascule vers Intercomptes -> réinitialise le filtre catégorie et expose les flux intercompte
    component.switchTab('interaccount');
    expect(component.selectedCategoryId()).toBeNull();
    expect(component.interAccountKpis().inflows).toBe(150);
    expect(component.interAccountKpis().outflows).toBe(500);
    expect(component.interAccountKpis().net).toBe(-350);
    expect(component.interAccountKpis().count).toBe(2);
    expect(component.interAccountSlices()).toEqual([
      expect.objectContaining({
        name: 'Compte épargne',
        totalVolume: 650,
        inflows: 150,
        outflows: 500,
        count: 2,
      }),
    ]);

    component.toggleInterAccountSlice('Compte épargne');
    expect(component.selectedInterAccountGroup()).toBe('Compte épargne');
    expect(component.filteredInterAccountTransactions()).toHaveLength(2);
  });

  it('navigue entre périodes précédente et suivante (année, trimestre, mois, plage personnalisée)', () => {
    const rules = signal<RulesConfig>(createDefaultRulesConfig());
    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const mockState = {
      transactions: signal<Transaction[]>([]).asReadonly(),
      activeTransactions: signal<Transaction[]>([]).asReadonly(),
      interAccountTransactions: signal<Transaction[]>([]).asReadonly(),
      interAccountCount: signal(0).asReadonly(),
      rules: rules.asReadonly(),
      categoryMap,
      getIbanGroupForIban: () => null,
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
    };

    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ThemeService, useValue: { isDark: signal(false).asReadonly() } },
      ],
    });

    const component = TestBed.runInInjectionContext(() => new DashboardComponent());

    // Année
    component.periodMode.set('year');
    component.selectedYear.set(2026);
    expect(component.canNavigatePeriod()).toBe(true);
    component.navigatePeriod(-1);
    expect(component.selectedYear()).toBe(2025);
    component.navigatePeriod(1);
    expect(component.selectedYear()).toBe(2026);

    // Trimestre (changement d'année T1 -> T4 et T4 -> T1)
    component.periodMode.set('quarter');
    component.selectedYear.set(2026);
    component.selectedQuarter.set(1);
    component.navigatePeriod(-1);
    expect(component.selectedYear()).toBe(2025);
    expect(component.selectedQuarter()).toBe(4);
    component.navigatePeriod(1);
    expect(component.selectedYear()).toBe(2026);
    expect(component.selectedQuarter()).toBe(1);

    // Mois (changement d'année janv. -> déc. et déc. -> janv.)
    component.periodMode.set('month');
    component.selectedMonth.set('2026-01');
    component.navigatePeriod(-1);
    expect(component.selectedMonth()).toBe('2025-12');
    expect(component.selectedYear()).toBe(2025);
    expect(component.selectedQuarter()).toBe(4);
    component.navigatePeriod(1);
    expect(component.selectedMonth()).toBe('2026-01');
    expect(component.selectedYear()).toBe(2026);
    expect(component.selectedQuarter()).toBe(1);

    // Plage personnalisée (décalage par la durée de la plage)
    component.periodMode.set('custom');
    component.customFrom.set('2026-03-01');
    component.customTo.set('2026-03-10');
    component.navigatePeriod(1);
    expect(component.customFrom()).toBe('2026-03-11');
    expect(component.customTo()).toBe('2026-03-20');
    component.navigatePeriod(-1);
    expect(component.customFrom()).toBe('2026-03-01');
    expect(component.customTo()).toBe('2026-03-10');

    // Moyenne par mois (fenêtre glissante 12 mois navigable mois par mois)
    component.periodMode.set('last12m_avg');
    component.rollingAnchorMonth.set('2026-12');
    expect(component.canNavigatePeriod()).toBe(true);
    expect(component.rollingYearWindow()).toEqual({
      from: '2025-12-01',
      to: '2026-11-30',
      monthsDivisor: 12,
    });
    component.navigatePeriod(-1);
    expect(component.rollingAnchorMonth()).toBe('2026-11');
    expect(component.rollingYearWindow()).toEqual({
      from: '2025-11-01',
      to: '2026-10-31',
      monthsDivisor: 12,
    });
    component.navigatePeriod(1);
    component.navigatePeriod(1);
    expect(component.rollingAnchorMonth()).toBe('2027-01');
    expect(component.rollingYearWindow()).toEqual({
      from: '2026-01-01',
      to: '2026-12-31',
      monthsDivisor: 12,
    });
    expect(computeRollingMonthWindow('2024-03')).toEqual({
      from: '2023-03-01',
      to: '2024-02-29',
      monthsDivisor: 12,
    });

    // Mode non navigable
    component.periodMode.set('all');
    expect(component.canNavigatePeriod()).toBe(false);
  });

  it('rend tous les sous-composants du tableau de bord et propage les interactions via Input/Output', () => {
    const rules = signal<RulesConfig>(createDefaultRulesConfig());
    const allTransactions = signal<Transaction[]>([
      {
        id: 'exp_1',
        date: '2026-04-10',
        amount: -120,
        currency: 'EUR',
        counterpartyName: 'DELHAIZE',
        merchantName: 'Delhaize',
        details: 'Courses',
        categoryId: 'alimentation-courses',
      },
      {
        id: 'inc_1',
        date: '2026-04-01',
        amount: 3000,
        currency: 'EUR',
        counterpartyName: 'EMPLOYEUR SA',
        merchantName: 'Employeur SA',
        details: 'Salaire avril',
        categoryId: 'revenus-salaire',
      },
      {
        id: 'ic_1',
        date: '2026-04-05',
        amount: -500,
        currency: 'EUR',
        accountIban: 'BE10000000000001',
        counterpartyIban: 'BE99000000000099',
        counterpartyName: 'EPARGNE PERSO',
        details: 'Virement vers épargne',
        ignoredTransfer: true,
      },
    ]);

    const activeTransactions = computed(() =>
      allTransactions().filter((tx) => !tx.ignoredTransfer),
    );
    const interAccountTransactions = computed(() =>
      allTransactions().filter((tx) => Boolean(tx.ignoredTransfer)),
    );
    const categoryMap = computed(() => {
      const map = new Map<string, Category>();
      for (const c of rules().categories) map.set(c.id, c);
      return map;
    });

    const mockState = {
      transactions: allTransactions.asReadonly(),
      activeTransactions,
      interAccountTransactions,
      interAccountCount: computed(() => interAccountTransactions().length),
      rules: rules.asReadonly(),
      categoryMap,
      getIbanGroupForIban: () => null,
      getTransactionFileTag: () => null,
      getCategoryFullLabel: (id?: string, fallback = 'Non catégorisé') =>
        getCategoryFullLabel(id, categoryMap(), fallback),
      getCategoryColor: (id?: string, fallback = '#94a3b8') =>
        getCategoryEffectiveColor(id, categoryMap(), fallback),
    };

    TestBed.configureTestingModule({
      imports: [DashboardComponent],
      providers: [
        provideRouter([]),
        { provide: BudgetStateService, useValue: mockState },
        { provide: ThemeService, useValue: { isDark: signal(false).asReadonly() } },
      ],
    });

    const fixture = TestBed.createComponent(DashboardComponent);
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;

    expect(el.textContent).toContain('Tableau de bord');
    expect(el.textContent).toContain('Top 10 des commerçants');
    expect(el.textContent).toContain('Delhaize');

    // Bascule vers Rentrées
    fixture.componentInstance.switchTab('income');
    fixture.detectChanges();
    expect(el.textContent).toContain('Top 10 des sources de rentrées');
    expect(el.textContent).toContain('Employeur SA');

    // Bascule vers Intercomptes
    fixture.componentInstance.switchTab('interaccount');
    fixture.detectChanges();
    expect(el.textContent).toContain('Opérations intercompte');
    expect(el.textContent).toContain('EPARGNE PERSO');
  });
});
