import {
  Component,
  ElementRef,
  OnDestroy,
  computed,
  effect,
  inject,
  signal,
  viewChild,
} from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { Router, RouterLink } from '@angular/router';
import Chart from 'chart.js/auto';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { ThemeService } from '../../core/services/theme.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  CATEGORY_COLOR_PALETTE,
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  getCategoryAndDescendantIds,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  getLevel1Category,
  parseTransactionPreview,
} from '../../models';

const FR_MONTHS_LONG = [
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

const FR_MONTHS_SHORT = [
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

export interface RollingYearWindow {
  from: string;
  to: string;
  monthsDivisor: number;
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

  const startYear = Number(earliest.slice(0, 4));
  const startMonth = Number(earliest.slice(5, 7));
  const endYear = Number(to.slice(0, 4));
  const endMonth = Number(to.slice(5, 7));
  const spanMonths = (endYear - startYear) * 12 + (endMonth - startMonth) + 1;
  const monthsDivisor = Math.min(12, Math.max(1, spanMonths));

  return { from, to, monthsDivisor };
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

  const startYear = Number(earliest.slice(0, 4));
  const startMonth = Number(earliest.slice(5, 7));
  const endYear = Number(latest.slice(0, 4));
  const endMonth = Number(latest.slice(5, 7));
  const spanMonths = (endYear - startYear) * 12 + (endMonth - startMonth) + 1;
  const monthsDivisor = Math.min(12, Math.max(1, spanMonths));

  return { from, to: latest, monthsDivisor };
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

interface CategorySlice {
  categoryId: string;
  name: string;
  color: string;
  total: number;
  count: number;
  sharePct: number;
}

interface InterAccountSlice {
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

interface TopMerchant {
  name: string;
  total: number;
  count: number;
  sharePct: number;
  ibanGroupCount?: number;
}

interface AccountFlowSummary {
  key: string;
  label: string;
  color: string;
  income: number;
  expenses: number;
  count: number;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CurrencyPipe, DecimalPipe, FormsModule, RouterLink, TransactionDetailModalComponent],
  template: `
    <div class="space-y-6">
      <!-- En-tête + Filtres globaux -->
      <div class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Tableau de bord</h1>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-slate-500 dark:text-slate-400">
            <span>{{ periodLabel() }} · {{ activeTabTransactionCount() }} opération(s)</span>
            @if (state.interAccountCount() > 0 && activeTab() !== 'interaccount') {
              <span>·</span>
              <button
                type="button"
                (click)="switchTab('interaccount')"
                class="text-xs font-medium text-sky-600 hover:underline dark:text-sky-400"
              >
                {{ state.interAccountCount() }} transaction(s) intercompte
              </button>
            }
          </p>
        </div>

        <!-- Barre de filtres de période -->
        <div
          class="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2 shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          <div class="inline-flex items-center gap-1.5">
            <button
              type="button"
              (click)="navigatePeriod(-1)"
              [disabled]="!canNavigatePeriod()"
              aria-label="Période précédente"
              title="Période précédente"
              class="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-slate-200 disabled:hover:bg-slate-50 disabled:hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
            >
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M15.75 19.5L8.25 12l7.5-7.5" />
              </svg>
            </button>

            <select
              [ngModel]="periodMode()"
              (ngModelChange)="periodMode.set($event)"
              aria-label="Type de période"
              class="h-8 rounded-xl border border-slate-200 bg-slate-50 px-3 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
            >
              <option value="month">Mois ({{ selectedMonthShortLabel() }})</option>
              <option value="quarter">Trimestre (T{{ selectedQuarter() }} {{ selectedYear() }})</option>
              <option value="year">Année complète ({{ selectedYear() }})</option>
              <option value="last12m_avg">Moyenne / mois ({{ rollingWindowShortLabel() }})</option>
              <option value="all">Tout l’historique</option>
              <option value="custom">Plage personnalisée</option>
            </select>

            <button
              type="button"
              (click)="navigatePeriod(1)"
              [disabled]="!canNavigatePeriod()"
              aria-label="Période suivante"
              title="Période suivante"
              class="inline-flex h-8 w-8 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-slate-700 transition hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 disabled:cursor-not-allowed disabled:opacity-35 disabled:hover:border-slate-200 disabled:hover:bg-slate-50 disabled:hover:text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200 dark:hover:border-indigo-700 dark:hover:bg-indigo-950/60 dark:hover:text-indigo-300"
            >
              <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
              </svg>
            </button>
          </div>

          @if (periodMode() === 'custom') {
            <div class="inline-flex items-center gap-1.5">
              <input
                type="date"
                [ngModel]="customFrom()"
                (ngModelChange)="customFrom.set($event)"
                aria-label="Date de début"
                class="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <span class="text-xs text-slate-400">→</span>
              <input
                type="date"
                [ngModel]="customTo()"
                (ngModelChange)="customTo.set($event)"
                aria-label="Date de fin"
                class="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            </div>
          }
        </div>
      </div>

      @if (state.transactions().length === 0) {
        <div
          class="rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900"
        >
          <h2 class="text-lg font-semibold text-slate-900 dark:text-white">
            Aucune transaction dans ce projet
          </h2>
          <p class="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Importez votre premier export CSV BNP Paribas Fortis pour voir apparaître vos KPIs et
            graphiques budgétaires.
          </p>
          <a
            routerLink="/import"
            class="mt-6 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
          >
            Importer un fichier CSV
          </a>
        </div>
      } @else {
        <!-- 3 Onglets : Dépenses / Rentrées / Intercomptes -->
        <div
          class="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800"
          role="tablist"
          aria-label="Vues du tableau de bord"
        >
          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === 'expenses'"
            (click)="switchTab('expenses')"
            class="inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition"
            [class]="
              activeTab() === 'expenses'
                ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            "
          >
            <span>Dépenses</span>
            <span
              class="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              [class]="
                activeTab() === 'expenses'
                  ? 'bg-indigo-100 text-indigo-700 dark:bg-indigo-950/70 dark:text-indigo-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              "
            >
              {{ periodExpenseCount() }}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === 'income'"
            (click)="switchTab('income')"
            class="inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition"
            [class]="
              activeTab() === 'income'
                ? 'border-emerald-600 text-emerald-600 dark:border-emerald-400 dark:text-emerald-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            "
          >
            <span>Rentrées</span>
            <span
              class="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              [class]="
                activeTab() === 'income'
                  ? 'bg-emerald-100 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              "
            >
              {{ periodIncomeTransactions().length }}
            </span>
          </button>

          <button
            type="button"
            role="tab"
            [attr.aria-selected]="activeTab() === 'interaccount'"
            (click)="switchTab('interaccount')"
            class="inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition"
            [class]="
              activeTab() === 'interaccount'
                ? 'border-sky-600 text-sky-600 dark:border-sky-400 dark:text-sky-400'
                : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
            "
          >
            <span>Intercomptes</span>
            <span
              class="rounded-full px-2 py-0.5 text-[11px] font-bold tabular-nums"
              [class]="
                activeTab() === 'interaccount'
                  ? 'bg-sky-100 text-sky-700 dark:bg-sky-950/70 dark:text-sky-300'
                  : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
              "
            >
              {{ periodInterAccountTransactions().length }}
            </span>
          </button>
        </div>

        <!-- ========================================================= -->
        <!-- ONGLET 1 : DÉPENSES (TABLEAU DE BORD ACTUEL)              -->
        <!-- ========================================================= -->
        @if (activeTab() === 'expenses') {
          <!-- Badge filtre catégorie actif (issu du clic sur le Donut ou sous-catégorie) -->
          @if (selectedCategoryId(); as activeCatId) {
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-indigo-200 bg-indigo-50/80 px-4 py-3 dark:border-indigo-900/70 dark:bg-indigo-950/50"
            >
              <div class="flex items-center gap-2 text-sm text-indigo-900 dark:text-indigo-200">
                <span
                  class="h-3 w-3 shrink-0 rounded-full"
                  [style.background-color]="categoryColor(activeCatId)"
                ></span>
                <span>Filtre catégorie actif :</span>
                <span class="font-bold">{{ categoryLabel(activeCatId) }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                @if (selectedParentId(); as parentId) {
                  <button
                    type="button"
                    (click)="selectedCategoryId.set(parentId)"
                    class="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200"
                  >
                    ← {{ categoryLabel(parentId) }}
                  </button>
                }
                <button
                  type="button"
                  (click)="openTransactionsForCategory(activeCatId)"
                  class="rounded-lg bg-indigo-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500"
                >
                  Voir les transactions
                </button>
                <button
                  type="button"
                  (click)="selectedCategoryId.set(null)"
                  class="rounded-lg border border-indigo-300 bg-white px-3 py-1.5 text-xs font-medium text-indigo-800 hover:bg-indigo-50 dark:border-indigo-800 dark:bg-slate-900 dark:text-indigo-200"
                >
                  Effacer le filtre
                </button>
              </div>
            </div>
          }

          <!-- 5 Cartes KPI -->
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-5">
            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Revenus moyens / mois' : 'Revenus totaux' }}
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {{ kpis().income | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : {{ kpis().totalIncome | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Dépenses moyennes / mois' : 'Dépenses totales' }}
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-rose-600 dark:text-rose-400">
                {{ kpis().expenses | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : {{ kpis().totalExpenses | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Solde net moyen / mois' : 'Solde net' }}
              </p>
              <p
                class="mt-2 text-2xl font-bold tabular-nums"
                [class]="
                  kpis().net >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                "
              >
                {{ kpis().net | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : {{ kpis().totalNet | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">Taux d’épargne</p>
              <p
                class="mt-2 text-2xl font-bold tabular-nums"
                [class]="
                  kpis().savingsRate >= 0
                    ? 'text-indigo-600 dark:text-indigo-400'
                    : 'text-rose-600 dark:text-rose-400'
                "
              >
                @if (kpis().income > 0) {
                  {{ kpis().savingsRate | number: '1.1-1' }} %
                } @else {
                  —
                }
              </p>
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div class="flex items-center justify-between">
                <p class="text-xs font-medium text-slate-500 dark:text-slate-400">Catégorisées</p>
                @if (kpis().categorizedPct < 100) {
                  <a
                    routerLink="/transactions"
                    [queryParams]="{ category: 'uncategorized' }"
                    class="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                  >
                    Compléter →
                  </a>
                }
              </div>
              <p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {{ kpis().categorizedPct | number: '1.0-1' }} %
              </p>
            </div>
          </div>

          <!-- Répartition par compte / tag & lien rapide vers l'onglet Intercomptes -->
          @if (
            revenueBreakdown().accounts.length > 0 ||
            revenueBreakdown().interAccountInflowsCount > 0 ||
            revenueBreakdown().interAccountOutflowsCount > 0
          ) {
            <div
              class="flex flex-col gap-2.5 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div class="flex flex-wrap items-center justify-between gap-3">
                <div class="flex flex-wrap items-center gap-2">
                  <span class="font-semibold text-slate-500 dark:text-slate-400">Par compte :</span>
                  @for (acc of revenueBreakdown().accounts; track acc.key) {
                    <span
                      class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium"
                      [style.background-color]="acc.color + '1a'"
                      [style.color]="acc.color"
                    >
                      <span
                        class="h-1.5 w-1.5 rounded-full"
                        [style.background-color]="acc.color"
                      ></span>
                      <span>{{ acc.label }} :</span>
                      <strong class="tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{{ acc.income | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                      <span class="opacity-40">/</span>
                      <strong class="tabular-nums text-rose-600 dark:text-rose-400">
                        -{{ acc.expenses | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                    </span>
                  }
                </div>

                @if (
                  revenueBreakdown().interAccountInflowsCount > 0 ||
                  revenueBreakdown().interAccountOutflowsCount > 0
                ) {
                  <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                    <button
                      type="button"
                      (click)="switchTab('interaccount')"
                      class="inline-flex items-center gap-1.5 rounded-lg bg-sky-50 px-2.5 py-1 font-medium text-sky-800 transition hover:bg-sky-100 dark:bg-sky-950/60 dark:text-sky-200 dark:hover:bg-sky-950"
                      title="Ouvrir l’onglet Intercomptes"
                    >
                      <span>Intercomptes :</span>
                      @if (revenueBreakdown().interAccountInflowsCount > 0) {
                        <strong class="tabular-nums text-emerald-700 dark:text-emerald-400">
                          +{{ revenueBreakdown().interAccountInflowsTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                        </strong>
                      }
                      @if (
                        revenueBreakdown().interAccountInflowsCount > 0 &&
                        revenueBreakdown().interAccountOutflowsCount > 0
                      ) {
                        <span class="opacity-40">/</span>
                      }
                      @if (revenueBreakdown().interAccountOutflowsCount > 0) {
                        <strong class="tabular-nums text-rose-700 dark:text-rose-400">
                          -{{ revenueBreakdown().interAccountOutflowsTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                        </strong>
                      }
                    </button>
                  </div>
                }
              </div>
            </div>
          }

          <!-- Graphiques principaux -->
          <div class="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <!-- Donut Dépenses par catégorie -->
            <section
              class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-5"
            >
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                    {{
                      isMonthlyAverageMode()
                        ? 'Dépenses moyennes / mois par catégorie'
                        : 'Dépenses par catégorie'
                    }}
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Cliquez sur une tranche pour filtrer · couleurs personnalisées
                  </p>
                </div>

                <!-- Toggle Niveau 1 / Niveau 2 -->
                <div
                  class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
                >
                  <button
                    type="button"
                    (click)="chartLevel.set(1)"
                    class="rounded-lg px-2.5 py-1 transition"
                    [class]="
                      chartLevel() === 1
                        ? 'bg-white text-indigo-600 shadow-xs dark:bg-slate-900 dark:text-indigo-400'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    "
                  >
                    Niveau 1
                  </button>
                  <button
                    type="button"
                    (click)="chartLevel.set(2)"
                    class="rounded-lg px-2.5 py-1 transition"
                    [class]="
                      chartLevel() === 2
                        ? 'bg-white text-indigo-600 shadow-xs dark:bg-slate-900 dark:text-indigo-400'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    "
                  >
                    Niveau 2
                  </button>
                </div>
              </div>

              @if (expenseSlices().length === 0) {
                <div class="flex flex-1 items-center justify-center py-16 text-sm text-slate-400">
                  Aucune dépense sur cette période.
                </div>
              } @else {
                <div class="relative mx-auto mt-4 h-64 w-full max-w-xs">
                  <canvas #donutCanvas></canvas>
                </div>

                <!-- Légende interactive -->
                <ul class="mt-4 max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  @for (slice of expenseSlices(); track slice.categoryId) {
                    <li>
                      <button
                        type="button"
                        (click)="toggleCategorySlice(slice.categoryId)"
                        class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition"
                        [class]="
                          isSliceHighlighted(slice.categoryId)
                            ? 'bg-indigo-50 ring-1 ring-indigo-300 dark:bg-indigo-950/70 dark:ring-indigo-700'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        "
                      >
                        <span class="flex min-w-0 items-center gap-2">
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            [style.background-color]="slice.color"
                          ></span>
                          <span class="truncate font-medium text-slate-800 dark:text-slate-200">
                            {{ slice.name }}
                          </span>
                          <span class="text-[11px] text-slate-400">({{ slice.count }})</span>
                        </span>
                        <span class="ml-3 shrink-0 font-semibold tabular-nums text-slate-900 dark:text-white">
                          {{ slice.total | currency: 'EUR' : 'symbol' : '1.0-0' }}@if (isMonthlyAverageMode()) {<span class="font-normal text-slate-400">/mois</span>}
                          <span class="ml-1 font-normal text-slate-400">
                            {{ slice.sharePct | number: '1.0-0' }}%
                          </span>
                        </span>
                      </button>
                    </li>
                  }
                </ul>

                <!-- Détail des sous-catégories lorsqu'une catégorie de niveau 1 est sélectionnée -->
                @if (activeSubcategoryBreakdown().length > 0) {
                  <div class="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <p class="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Sous-catégories de « {{ categoryLabel(activeLevel1Id()!) }} »
                    </p>
                    <ul class="space-y-1.5 text-xs">
                      @for (sub of activeSubcategoryBreakdown(); track sub.categoryId) {
                        <li>
                          <button
                            type="button"
                            (click)="toggleCategorySlice(sub.categoryId)"
                            class="w-full rounded-xl px-2.5 py-1.5 text-left transition"
                            [class]="
                              selectedCategoryId() === sub.categoryId
                                ? 'bg-indigo-50 ring-1 ring-indigo-300 dark:bg-indigo-950/70 dark:ring-indigo-700'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            "
                          >
                            <div class="flex items-center justify-between gap-2">
                              <span class="flex min-w-0 items-center gap-2">
                                <span
                                  class="h-2 w-2 shrink-0 rounded-full"
                                  [style.background-color]="sub.color"
                                ></span>
                                <span class="truncate font-medium text-slate-700 dark:text-slate-200">
                                  {{ sub.name }}
                                </span>
                                <span class="text-[10px] text-slate-400">({{ sub.count }})</span>
                              </span>
                              <span class="shrink-0 font-semibold tabular-nums text-slate-800 dark:text-slate-100">
                                {{ sub.total | currency: 'EUR' : 'symbol' : '1.0-0' }}@if (isMonthlyAverageMode()) {<span class="font-normal text-slate-400">/mois</span>}
                                <span class="ml-1 font-normal text-slate-400">
                                  {{ sub.sharePct | number: '1.0-0' }}%
                                </span>
                              </span>
                            </div>
                            <div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                class="h-full rounded-full"
                                [style.background-color]="sub.color"
                                [style.width.%]="sub.sharePct"
                              ></div>
                            </div>
                          </button>
                        </li>
                      }
                    </ul>
                  </div>
                }
              }
            </section>

            <!-- Barres empilées mensuelles + Courbe des revenus -->
            <section
              class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-7"
            >
              <div>
                <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                  Évolution mensuelle des dépenses & revenus
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  @if (isMonthlyAverageMode()) {
                    Barres empilées ({{ monthlyGroupingLabel() }}) aux couleurs des catégories +
                    moyennes mensuelles en pointillés
                  } @else {
                    Barres empilées ({{ monthlyGroupingLabel() }}) aux couleurs des catégories + courbe
                    verte des revenus
                  }
                </p>
              </div>

              @if (monthlyLabels().length === 0) {
                <div class="flex flex-1 items-center justify-center py-20 text-sm text-slate-400">
                  Aucune donnée mensuelle sur cette période.
                </div>
              } @else {
                <div class="relative mt-4 min-h-[320px] flex-1">
                  <canvas #monthlyCanvas></canvas>
                </div>
              }
            </section>
          </div>

          <!-- Top 10 des commerçants -->
          <section
            class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="flex items-center justify-between">
              <div>
                <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                  Top 10 des commerçants
                  @if (selectedCategoryId(); as catId) {
                    <span class="text-indigo-600 dark:text-indigo-400">
                      — {{ categoryLabel(catId) }}
                    </span>
                  }
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  {{
                    isMonthlyAverageMode()
                      ? 'Classés par dépense moyenne mensuelle sur la dernière année'
                      : 'Classés par montant total dépensé sur la période sélectionnée'
                  }}
                </p>
              </div>
              <a
                routerLink="/transactions"
                [queryParams]="{ category: 'all' }"
                class="text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
              >
                Toutes les transactions →
              </a>
            </div>

            @if (topMerchants().length === 0) {
              <p class="mt-4 text-sm text-slate-500 dark:text-slate-400">
                Aucune dépense à classer pour ce filtre.
              </p>
            } @else {
              <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                @for (m of topMerchants(); track m.name; let i = $index) {
                  <div class="rounded-xl border border-slate-100 p-3 dark:border-slate-800">
                    <div class="flex items-center justify-between gap-2 text-sm">
                      <div class="flex min-w-0 items-center gap-2">
                        <span
                          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-100 text-xs font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {{ i + 1 }}
                        </span>
                        <span class="truncate font-semibold text-slate-900 dark:text-white">
                          {{ m.name }}
                        </span>
                        @if (m.ibanGroupCount && m.ibanGroupCount > 1) {
                          <span
                            class="shrink-0 rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:bg-teal-950/70 dark:text-teal-300"
                            title="Dépenses cumulées sur plusieurs IBAN regroupés"
                          >
                            {{ m.ibanGroupCount }} IBAN
                          </span>
                        }
                        <span class="shrink-0 text-xs text-slate-400">({{ m.count }}×)</span>
                      </div>
                      <span class="shrink-0 font-bold tabular-nums text-slate-900 dark:text-white">
                        {{ m.total | currency: 'EUR' : 'symbol' : '1.2-2' }}@if (isMonthlyAverageMode()) {<span class="text-xs font-normal text-slate-400">/mois</span>}
                      </span>
                    </div>
                    <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        class="h-full rounded-full"
                        [style.background-color]="
                          selectedCategoryId() ? categoryColor(selectedCategoryId()!) : '#6366f1'
                        "
                        [style.width.%]="m.sharePct"
                      ></div>
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        }

        <!-- ========================================================= -->
        <!-- ONGLET 2 : RENTRÉES                                       -->
        <!-- ========================================================= -->
        @if (activeTab() === 'income') {
          <!-- Badge filtre catégorie actif -->
          @if (selectedCategoryId(); as activeCatId) {
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-emerald-200 bg-emerald-50/80 px-4 py-3 dark:border-emerald-900/70 dark:bg-emerald-950/50"
            >
              <div class="flex items-center gap-2 text-sm text-emerald-900 dark:text-emerald-200">
                <span
                  class="h-3 w-3 shrink-0 rounded-full"
                  [style.background-color]="categoryColor(activeCatId)"
                ></span>
                <span>Filtre catégorie actif :</span>
                <span class="font-bold">{{ categoryLabel(activeCatId) }}</span>
              </div>
              <div class="flex flex-wrap items-center gap-2">
                @if (selectedParentId(); as parentId) {
                  <button
                    type="button"
                    (click)="selectedCategoryId.set(parentId)"
                    class="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
                  >
                    ← {{ categoryLabel(parentId) }}
                  </button>
                }
                <button
                  type="button"
                  (click)="openTransactionsForCategory(activeCatId)"
                  class="rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Voir les transactions
                </button>
                <button
                  type="button"
                  (click)="selectedCategoryId.set(null)"
                  class="rounded-lg border border-emerald-300 bg-white px-3 py-1.5 text-xs font-medium text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:bg-slate-900 dark:text-emerald-200"
                >
                  Effacer le filtre
                </button>
              </div>
            </div>
          }

          <!-- 4 Cartes KPI Rentrées -->
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Rentrées moyennes / mois' : 'Rentrées totales' }}
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                {{ incomeKpis().income | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : {{ incomeKpis().totalIncome | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                Nombre de rentrées
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {{ incomeKpis().count }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  {{ incomeKpis().avgCountPerMonth | number: '1.1-1' }} / mois
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                Montant moyen / rentrée
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                @if (incomeKpis().count > 0) {
                  {{ incomeKpis().avgPerTx | currency: 'EUR' : 'symbol' : '1.2-2' }}
                } @else {
                  —
                }
              </p>
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div class="flex items-center justify-between">
                <p class="text-xs font-medium text-slate-500 dark:text-slate-400">Catégorisées</p>
                @if (incomeKpis().categorizedPct < 100) {
                  <a
                    routerLink="/transactions"
                    [queryParams]="{ category: 'uncategorized' }"
                    class="text-[11px] font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
                  >
                    Compléter →
                  </a>
                }
              </div>
              <p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {{ incomeKpis().categorizedPct | number: '1.0-1' }} %
              </p>
            </div>
          </div>

          <!-- Répartition des rentrées par compte -->
          @if (incomeAccountBreakdown().length > 0) {
            <div
              class="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <span class="font-semibold text-slate-500 dark:text-slate-400">Par compte :</span>
              @for (acc of incomeAccountBreakdown(); track acc.key) {
                <span
                  class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium"
                  [style.background-color]="acc.color + '1a'"
                  [style.color]="acc.color"
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full"
                    [style.background-color]="acc.color"
                  ></span>
                  <span>{{ acc.label }} :</span>
                  <strong class="tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{{ acc.income | currency: 'EUR' : 'symbol' : '1.2-2' }}
                  </strong>
                  <span class="opacity-70">({{ acc.count }})</span>
                </span>
              }
            </div>
          }

          <!-- Graphiques Rentrées -->
          <div class="grid grid-cols-1 gap-6 xl:grid-cols-12">
            <!-- Donut Rentrées par catégorie -->
            <section
              class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-5"
            >
              <div class="flex flex-wrap items-start justify-between gap-2">
                <div>
                  <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                    {{
                      isMonthlyAverageMode()
                        ? 'Rentrées moyennes / mois par catégorie'
                        : 'Rentrées par catégorie'
                    }}
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Cliquez sur une tranche pour filtrer · couleurs personnalisées
                  </p>
                </div>

                <!-- Toggle Niveau 1 / Niveau 2 -->
                <div
                  class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 text-[11px] font-semibold dark:border-slate-700 dark:bg-slate-800"
                >
                  <button
                    type="button"
                    (click)="chartLevel.set(1)"
                    class="rounded-lg px-2.5 py-1 transition"
                    [class]="
                      chartLevel() === 1
                        ? 'bg-white text-emerald-600 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    "
                  >
                    Niveau 1
                  </button>
                  <button
                    type="button"
                    (click)="chartLevel.set(2)"
                    class="rounded-lg px-2.5 py-1 transition"
                    [class]="
                      chartLevel() === 2
                        ? 'bg-white text-emerald-600 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
                        : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                    "
                  >
                    Niveau 2
                  </button>
                </div>
              </div>

              @if (incomeSlices().length === 0) {
                <div class="flex flex-1 items-center justify-center py-16 text-sm text-slate-400">
                  Aucune rentrée sur cette période.
                </div>
              } @else {
                <div class="relative mx-auto mt-4 h-64 w-full max-w-xs">
                  <canvas #donutCanvas></canvas>
                </div>

                <!-- Légende interactive -->
                <ul class="mt-4 max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  @for (slice of incomeSlices(); track slice.categoryId) {
                    <li>
                      <button
                        type="button"
                        (click)="toggleCategorySlice(slice.categoryId)"
                        class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition"
                        [class]="
                          isSliceHighlighted(slice.categoryId)
                            ? 'bg-emerald-50 ring-1 ring-emerald-300 dark:bg-emerald-950/70 dark:ring-emerald-700'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        "
                      >
                        <span class="flex min-w-0 items-center gap-2">
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            [style.background-color]="slice.color"
                          ></span>
                          <span class="truncate font-medium text-slate-800 dark:text-slate-200">
                            {{ slice.name }}
                          </span>
                          <span class="text-[11px] text-slate-400">({{ slice.count }})</span>
                        </span>
                        <span class="ml-3 shrink-0 font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                          +{{ slice.total | currency: 'EUR' : 'symbol' : '1.0-0' }}@if (isMonthlyAverageMode()) {<span class="font-normal text-slate-400">/mois</span>}
                          <span class="ml-1 font-normal text-slate-400">
                            {{ slice.sharePct | number: '1.0-0' }}%
                          </span>
                        </span>
                      </button>
                    </li>
                  }
                </ul>

                <!-- Détail sous-catégories -->
                @if (activeIncomeSubcategoryBreakdown().length > 0) {
                  <div class="mt-4 border-t border-slate-100 pt-3 dark:border-slate-800">
                    <p class="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Sous-catégories de « {{ categoryLabel(activeLevel1Id()!) }} »
                    </p>
                    <ul class="space-y-1.5 text-xs">
                      @for (sub of activeIncomeSubcategoryBreakdown(); track sub.categoryId) {
                        <li>
                          <button
                            type="button"
                            (click)="toggleCategorySlice(sub.categoryId)"
                            class="w-full rounded-xl px-2.5 py-1.5 text-left transition"
                            [class]="
                              selectedCategoryId() === sub.categoryId
                                ? 'bg-emerald-50 ring-1 ring-emerald-300 dark:bg-emerald-950/70 dark:ring-emerald-700'
                                : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                            "
                          >
                            <div class="flex items-center justify-between gap-2">
                              <span class="flex min-w-0 items-center gap-2">
                                <span
                                  class="h-2 w-2 shrink-0 rounded-full"
                                  [style.background-color]="sub.color"
                                ></span>
                                <span class="truncate font-medium text-slate-700 dark:text-slate-200">
                                  {{ sub.name }}
                                </span>
                                <span class="text-[10px] text-slate-400">({{ sub.count }})</span>
                              </span>
                              <span class="shrink-0 font-semibold tabular-nums text-emerald-700 dark:text-emerald-400">
                                +{{ sub.total | currency: 'EUR' : 'symbol' : '1.0-0' }}@if (isMonthlyAverageMode()) {<span class="font-normal text-slate-400">/mois</span>}
                                <span class="ml-1 font-normal text-slate-400">
                                  {{ sub.sharePct | number: '1.0-0' }}%
                                </span>
                              </span>
                            </div>
                            <div class="mt-1 h-1 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                              <div
                                class="h-full rounded-full"
                                [style.background-color]="sub.color"
                                [style.width.%]="sub.sharePct"
                              ></div>
                            </div>
                          </button>
                        </li>
                      }
                    </ul>
                  </div>
                }
              }
            </section>

            <!-- Barres empilées mensuelles des rentrées -->
            <section
              class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-7"
            >
              <div>
                <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                  Évolution mensuelle des rentrées
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  @if (isMonthlyAverageMode()) {
                    Barres empilées ({{ monthlyGroupingLabel() }}) par catégorie + moyenne mensuelle
                    en pointillés
                  } @else {
                    Barres empilées ({{ monthlyGroupingLabel() }}) aux couleurs des catégories
                  }
                </p>
              </div>

              @if (incomeMonthlyLabels().length === 0) {
                <div class="flex flex-1 items-center justify-center py-20 text-sm text-slate-400">
                  Aucune rentrée mensuelle sur cette période.
                </div>
              } @else {
                <div class="relative mt-4 min-h-[320px] flex-1">
                  <canvas #monthlyCanvas></canvas>
                </div>
              }
            </section>
          </div>

          <!-- Top 10 des sources de rentrées -->
          <section
            class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="flex items-center justify-between">
              <div>
                <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                  Top 10 des sources de rentrées
                  @if (selectedCategoryId(); as catId) {
                    <span class="text-emerald-600 dark:text-emerald-400">
                      — {{ categoryLabel(catId) }}
                    </span>
                  }
                </h2>
                <p class="text-xs text-slate-500 dark:text-slate-400">
                  {{
                    isMonthlyAverageMode()
                      ? 'Classées par rentrée moyenne mensuelle sur la dernière année'
                      : 'Classées par montant total reçu sur la période sélectionnée'
                  }}
                </p>
              </div>
              <a
                routerLink="/transactions"
                [queryParams]="{ category: 'all', min: '0.01' }"
                class="text-xs font-semibold text-emerald-600 hover:underline dark:text-emerald-400"
              >
                Voir les rentrées →
              </a>
            </div>

            @if (topIncomeSources().length === 0) {
              <p class="mt-4 text-sm text-slate-500 dark:text-slate-400">
                Aucune rentrée à classer pour ce filtre.
              </p>
            } @else {
              <div class="mt-4 grid grid-cols-1 gap-3 md:grid-cols-2">
                @for (m of topIncomeSources(); track m.name; let i = $index) {
                  <div class="rounded-xl border border-slate-100 p-3 dark:border-slate-800">
                    <div class="flex items-center justify-between gap-2 text-sm">
                      <div class="flex min-w-0 items-center gap-2">
                        <span
                          class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-xs font-bold text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300"
                        >
                          {{ i + 1 }}
                        </span>
                        <span class="truncate font-semibold text-slate-900 dark:text-white">
                          {{ m.name }}
                        </span>
                        @if (m.ibanGroupCount && m.ibanGroupCount > 1) {
                          <span
                            class="shrink-0 rounded-full bg-teal-50 px-1.5 py-0.5 text-[10px] font-semibold text-teal-700 dark:bg-teal-950/70 dark:text-teal-300"
                            title="Rentrées cumulées sur plusieurs IBAN regroupés"
                          >
                            {{ m.ibanGroupCount }} IBAN
                          </span>
                        }
                        <span class="shrink-0 text-xs text-slate-400">({{ m.count }}×)</span>
                      </div>
                      <span class="shrink-0 font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                        +{{ m.total | currency: 'EUR' : 'symbol' : '1.2-2' }}@if (isMonthlyAverageMode()) {<span class="text-xs font-normal text-slate-400">/mois</span>}
                      </span>
                    </div>
                    <div class="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
                      <div
                        class="h-full rounded-full"
                        [style.background-color]="
                          selectedCategoryId() ? categoryColor(selectedCategoryId()!) : '#10b981'
                        "
                        [style.width.%]="m.sharePct"
                      ></div>
                    </div>
                  </div>
                }
              </div>
            }
          </section>
        }

        <!-- ========================================================= -->
        <!-- ONGLET 3 : TRANSACTIONS INTERCOMPTE                       -->
        <!-- ========================================================= -->
        @if (activeTab() === 'interaccount') {
          <!-- Badge filtre groupe intercompte actif -->
          @if (selectedInterAccountGroup(); as activeGroup) {
            <div
              class="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-sky-200 bg-sky-50/80 px-4 py-3 dark:border-sky-900/70 dark:bg-sky-950/50"
            >
              <div class="flex items-center gap-2 text-sm text-sky-900 dark:text-sky-200">
                <span class="h-3 w-3 shrink-0 rounded-full bg-sky-500"></span>
                <span>Filtre intercompte actif :</span>
                <span class="font-bold">{{ activeGroup }}</span>
              </div>
              <button
                type="button"
                (click)="selectedInterAccountGroup.set(null)"
                class="rounded-lg border border-sky-300 bg-white px-3 py-1.5 text-xs font-medium text-sky-800 hover:bg-sky-50 dark:border-sky-800 dark:bg-slate-900 dark:text-sky-200"
              >
                Effacer le filtre
              </button>
            </div>
          }

          <!-- 4 Cartes KPI Intercomptes -->
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Entrées intercompte / mois' : 'Entrées intercompte' }}
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-emerald-600 dark:text-emerald-400">
                +{{ interAccountKpis().inflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : +{{ interAccountKpis().totalInflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Sorties intercompte / mois' : 'Sorties intercompte' }}
              </p>
              <p class="mt-2 text-2xl font-bold tabular-nums text-sky-600 dark:text-sky-400">
                -{{ interAccountKpis().outflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : -{{ interAccountKpis().totalOutflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                {{ isMonthlyAverageMode() ? 'Solde net intercompte / mois' : 'Solde net intercompte' }}
              </p>
              <p
                class="mt-2 text-2xl font-bold tabular-nums"
                [class]="
                  interAccountKpis().net >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                "
              >
                {{ interAccountKpis().net | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </p>
              @if (isMonthlyAverageMode()) {
                <p class="mt-1 text-[11px] tabular-nums text-slate-400">
                  Total : {{ interAccountKpis().totalNet | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </p>
              }
            </div>

            <div class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900">
              <div class="flex items-center justify-between">
                <p class="text-xs font-medium text-slate-500 dark:text-slate-400">Opérations</p>
                <a
                  routerLink="/settings"
                  [queryParams]="{ tab: 'transfers' }"
                  class="text-[11px] font-semibold text-sky-600 hover:underline dark:text-sky-400"
                >
                  Gérer les règles →
                </a>
              </div>
              <p class="mt-2 text-2xl font-bold tabular-nums text-slate-900 dark:text-white">
                {{ interAccountKpis().count }}
              </p>
              <p class="mt-1 text-[11px] text-slate-400">
                {{ interAccountKpis().inflowCount }} entrée(s) · {{ interAccountKpis().outflowCount }} sortie(s)
              </p>
            </div>
          </div>

          <!-- Répartition par compte propre -->
          @if (interAccountAccountBreakdown().length > 0) {
            <div
              class="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-3 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <span class="font-semibold text-slate-500 dark:text-slate-400">Par compte :</span>
              @for (acc of interAccountAccountBreakdown(); track acc.key) {
                <span
                  class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 font-medium"
                  [style.background-color]="acc.color + '1a'"
                  [style.color]="acc.color"
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full"
                    [style.background-color]="acc.color"
                  ></span>
                  <span>{{ acc.label }} :</span>
                  <strong class="tabular-nums text-emerald-600 dark:text-emerald-400">
                    +{{ acc.income | currency: 'EUR' : 'symbol' : '1.2-2' }}
                  </strong>
                  <span class="opacity-40">/</span>
                  <strong class="tabular-nums text-sky-600 dark:text-sky-400">
                    -{{ acc.expenses | currency: 'EUR' : 'symbol' : '1.2-2' }}
                  </strong>
                </span>
              }
            </div>
          }

          @if (periodInterAccountTransactions().length === 0) {
            <div
              class="rounded-3xl border border-dashed border-slate-300 bg-white p-10 text-center dark:border-slate-700 dark:bg-slate-900"
            >
              <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                Aucune transaction intercompte sur cette période
              </h2>
              <p class="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                Définissez vos règles intercompte (virements entre vos propres comptes, épargne,
                compte commun…) pour les suivre ici séparément de vos dépenses et rentrées.
              </p>
              <a
                routerLink="/settings"
                [queryParams]="{ tab: 'transfers' }"
                class="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-xs font-semibold text-white hover:bg-sky-500"
              >
                Configurer les règles intercompte →
              </a>
            </div>
          } @else {
            <!-- Graphiques Intercomptes -->
            <div class="grid grid-cols-1 gap-6 xl:grid-cols-12">
              <!-- Donut Volume intercompte par libellé / contrepartie -->
              <section
                class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-5"
              >
                <div>
                  <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                    {{
                      isMonthlyAverageMode()
                        ? 'Volume intercompte moyen / mois'
                        : 'Répartition par compte / règle'
                    }}
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Volume cumulé (entrées + sorties) · cliquez pour filtrer
                  </p>
                </div>

                <div class="relative mx-auto mt-4 h-64 w-full max-w-xs">
                  <canvas #donutCanvas></canvas>
                </div>

                <ul class="mt-4 max-h-56 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  @for (slice of interAccountSlices(); track slice.key) {
                    <li>
                      <button
                        type="button"
                        (click)="toggleInterAccountSlice(slice.key)"
                        class="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-left transition"
                        [class]="
                          selectedInterAccountGroup() === slice.key
                            ? 'bg-sky-50 ring-1 ring-sky-300 dark:bg-sky-950/70 dark:ring-sky-700'
                            : 'hover:bg-slate-50 dark:hover:bg-slate-800/60'
                        "
                      >
                        <span class="flex min-w-0 items-center gap-2">
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            [style.background-color]="slice.color"
                          ></span>
                          <span class="truncate font-medium text-slate-800 dark:text-slate-200">
                            {{ slice.name }}
                          </span>
                          <span class="text-[11px] text-slate-400">({{ slice.count }})</span>
                        </span>
                        <span class="ml-3 shrink-0 font-semibold tabular-nums text-slate-900 dark:text-white">
                          {{ slice.totalVolume | currency: 'EUR' : 'symbol' : '1.0-0' }}@if (isMonthlyAverageMode()) {<span class="font-normal text-slate-400">/mois</span>}
                          <span class="ml-1 font-normal text-slate-400">
                            {{ slice.sharePct | number: '1.0-0' }}%
                          </span>
                        </span>
                      </button>
                    </li>
                  }
                </ul>
              </section>

              <!-- Évolution mensuelle des flux intercompte -->
              <section
                class="flex flex-col rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900 xl:col-span-7"
              >
                <div>
                  <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                    Évolution mensuelle des flux intercompte
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Entrées vs sorties intercompte par mois
                  </p>
                </div>

                @if (interAccountMonthlyLabels().length === 0) {
                  <div class="flex flex-1 items-center justify-center py-20 text-sm text-slate-400">
                    Aucune donnée mensuelle sur cette période.
                  </div>
                } @else {
                  <div class="relative mt-4 min-h-[320px] flex-1">
                    <canvas #monthlyCanvas></canvas>
                  </div>
                }
              </section>
            </div>

            <!-- Liste des transactions intercompte -->
            <section
              class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div class="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 class="text-base font-semibold text-slate-900 dark:text-white">
                    Opérations intercompte ({{ filteredInterAccountTransactions().length }})
                    @if (selectedInterAccountGroup(); as grp) {
                      <span class="text-sky-600 dark:text-sky-400">— {{ grp }}</span>
                    }
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    Cliquez sur une opération pour consulter tous ses détails
                  </p>
                </div>
                <a
                  routerLink="/transactions"
                  [queryParams]="{ category: 'interaccount' }"
                  class="text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                >
                  Ouvrir dans Transactions →
                </a>
              </div>

              <div class="mt-4 divide-y divide-slate-100 dark:divide-slate-800">
                @for (tx of filteredInterAccountTransactions().slice(0, 50); track tx.id) {
                  @let preview = getPreview(tx);
                  @let fileTag = state.getTransactionFileTag(tx);
                  <button
                    type="button"
                    (click)="openTransactionDetail(tx)"
                    class="flex w-full items-center justify-between gap-3 rounded-xl px-2.5 py-2.5 text-left transition hover:bg-slate-50 dark:hover:bg-slate-800/60"
                  >
                    <div class="min-w-0 flex-1">
                      <div class="flex flex-wrap items-center gap-2">
                        <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
                          {{ formatDate(tx.date) }}
                        </span>
                        <span class="truncate text-sm font-semibold text-slate-900 dark:text-white">
                          {{ getInterAccountGroupLabel(tx) }}
                        </span>
                        @if (fileTag) {
                          <span
                            class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold"
                            [style.background-color]="fileTag.color + '1a'"
                            [style.color]="fileTag.color"
                          >
                            <span
                              class="h-1.5 w-1.5 rounded-full"
                              [style.background-color]="fileTag.color"
                            ></span>
                            {{ fileTag.name }}
                          </span>
                        }
                      </div>
                      <p class="mt-0.5 truncate text-xs text-slate-500 dark:text-slate-400">
                        {{ preview.communication || preview.extra || tx.counterpartyName || tx.details }}
                      </p>
                    </div>
                    <span
                      class="shrink-0 text-sm font-bold tabular-nums"
                      [class]="
                        tx.amount >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-sky-600 dark:text-sky-400'
                      "
                    >
                      {{ tx.amount >= 0 ? '+' : '' }}{{ tx.amount | currency: tx.currency : 'symbol' : '1.2-2' }}
                    </span>
                  </button>
                }
              </div>

              @if (filteredInterAccountTransactions().length > 50) {
                <div class="mt-3 text-center">
                  <a
                    routerLink="/transactions"
                    [queryParams]="{ category: 'interaccount' }"
                    class="text-xs font-semibold text-sky-600 hover:underline dark:text-sky-400"
                  >
                    Afficher les {{ filteredInterAccountTransactions().length }} opérations dans Transactions →
                  </a>
                </div>
              }
            </section>
          }
        }
      }

      <!-- Modale de détail complet d'une transaction (onglet Intercomptes) -->
      <app-transaction-detail-modal
        [transaction]="detailTransaction()"
        (closed)="closeTransactionDetail()"
      />
    </div>
  `,
})
export class DashboardComponent implements OnDestroy {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  readonly donutCanvas = viewChild<ElementRef<HTMLCanvasElement>>('donutCanvas');
  readonly monthlyCanvas = viewChild<ElementRef<HTMLCanvasElement>>('monthlyCanvas');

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

  private donutChart: Chart | null = null;
  private monthlyChart: Chart | null = null;
  private initializedYearFromData = false;

  readonly isMonthlyAverageMode = computed(() => this.periodMode() === 'last12m_avg');

  readonly rollingYearWindow = computed<RollingYearWindow>(() => {
    const active = this.state.activeTransactions();
    const source = active.length > 0 ? active : this.state.transactions();
    const dates = source.map((tx) => tx.date);
    return computeRollingMonthWindow(this.rollingAnchorMonth(), dates);
  });

  readonly rollingWindowShortLabel = computed<string>(() => {
    const win = this.rollingYearWindow();
    return `${this.formatYearMonthShort(win.from.slice(0, 7))} – ${this.formatYearMonthShort(win.to.slice(0, 7))}`;
  });

  readonly rollingYearBadge = computed(() => {
    const win = this.rollingYearWindow();
    return `${formatIsoDateFr(win.from)} → ${formatIsoDateFr(win.to)} · ÷ ${win.monthsDivisor} mois`;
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
    this.formatYearMonthShort(this.selectedMonth()),
  );

  private formatYearMonthShort(ym: string): string {
    const [yStr, mStr] = ym.split('-');
    const m = Number(mStr);
    if (Number.isFinite(m) && m >= 1 && m <= 12) {
      return `${FR_MONTHS_SHORT[m - 1]} ${yStr}`;
    }
    return ym;
  }

  readonly periodLabel = computed(() => {
    switch (this.periodMode()) {
      case 'month': {
        const [yStr, mStr] = this.selectedMonth().split('-');
        const m = Number(mStr);
        if (Number.isFinite(m) && m >= 1 && m <= 12) {
          return `${FR_MONTHS_LONG[m - 1]} ${yStr}`;
        }
        return `Mois ${this.selectedMonth()}`;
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

  /** Transactions actives (hors intercompte) filtrées par période, triées par date décroissante */
  readonly periodTransactions = computed<Transaction[]>(() => {
    const all = this.state.activeTransactions();
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;

    return all
      .filter((tx) => this.matchesSelectedPeriod(tx, mode, rollingWin))
      .sort(compareTransactionsByDateDesc);
  });

  readonly periodExpenseCount = computed<number>(
    () => this.periodTransactions().filter((tx) => tx.amount < 0).length,
  );

  /** Transactions de rentrées (montant > 0 hors intercompte) sur la période */
  readonly periodIncomeTransactions = computed<Transaction[]>(() =>
    this.periodTransactions().filter((tx) => tx.amount > 0),
  );

  /** Transactions intercompte sur la période, triées par date décroissante */
  readonly periodInterAccountTransactions = computed<Transaction[]>(() => {
    const all = this.state.interAccountTransactions();
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;

    return all
      .filter((tx) => this.matchesSelectedPeriod(tx, mode, rollingWin))
      .sort(compareTransactionsByDateDesc);
  });

  readonly activeTabTransactionCount = computed<number>(() => {
    switch (this.activeTab()) {
      case 'income':
        return this.filteredIncomeTransactions().length;
      case 'interaccount':
        return this.filteredInterAccountTransactions().length;
      case 'expenses':
      default:
        return this.filteredTransactions().length;
    }
  });

  /** Répartition des revenus & dépenses par compte/tag + totaux intercompte sur la période active */
  readonly revenueBreakdown = computed(() => {
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;
    const divisor = this.amountDivisor();

    const byAccount = new Map<string, AccountFlowSummary>();
    let interAccountInflowsTotal = 0;
    let interAccountInflowsCount = 0;
    let interAccountOutflowsTotal = 0;
    let interAccountOutflowsCount = 0;

    for (const tx of this.state.transactions()) {
      if (!this.matchesSelectedPeriod(tx, mode, rollingWin)) continue;

      if (tx.ignoredTransfer) {
        if (tx.amount >= 0) {
          interAccountInflowsTotal += tx.amount;
          interAccountInflowsCount++;
        } else {
          interAccountOutflowsTotal += Math.abs(tx.amount);
          interAccountOutflowsCount++;
        }
        continue;
      }

      this.accumulateAccountSummary(byAccount, tx);
    }

    return {
      accounts: this.finalizeAccountSummaries(byAccount, divisor),
      interAccountInflowsTotal: interAccountInflowsTotal / divisor,
      interAccountInflowsCount,
      interAccountOutflowsTotal: interAccountOutflowsTotal / divisor,
      interAccountOutflowsCount,
    };
  });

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
        const q = Math.floor((m - 1) / 3) + 1;
        return y === this.selectedYear() && q === this.selectedQuarter();
      }
      case 'custom':
        return (
          (!this.customFrom() || tx.date >= this.customFrom()) &&
          (!this.customTo() || tx.date <= this.customTo())
        );
    }
  }

  /** Si une sous-catégorie de niveau 2 est sélectionnée, retourne l'ID de son parent niveau 1 */
  readonly selectedParentId = computed<string | null>(() => {
    const active = this.selectedCategoryId();
    if (!active || active === UNCATEGORIZED_ID) return null;
    const cat = this.state.categoryMap().get(active);
    return cat?.parentId ?? null;
  });

  /** ID de la catégorie niveau 1 associée à la sélection active (niveau 1 ou niveau 2) */
  readonly activeLevel1Id = computed<string | null>(() => {
    const active = this.selectedCategoryId();
    if (!active || active === UNCATEGORIZED_ID) return null;
    const catMap = this.state.categoryMap();
    return getLevel1Category(active, catMap)?.id ?? null;
  });

  /** Transactions filtrées incluant le filtre catégorie (niveau 1 + sous-catégories, ou niveau 2) */
  readonly filteredTransactions = computed<Transaction[]>(() =>
    this.filterBySelectedCategory(this.periodTransactions()),
  );

  /** Rentrées filtrées incluant le filtre catégorie */
  readonly filteredIncomeTransactions = computed<Transaction[]>(() =>
    this.filterBySelectedCategory(this.periodIncomeTransactions()),
  );

  /** Transactions intercompte filtrées par le groupe sélectionné sur le Donut */
  readonly filteredInterAccountTransactions = computed<Transaction[]>(() => {
    const grp = this.selectedInterAccountGroup();
    const list = this.periodInterAccountTransactions();
    if (!grp) return list;
    return list.filter((tx) => this.getInterAccountGroupLabel(tx) === grp);
  });

  private filterBySelectedCategory(list: Transaction[]): Transaction[] {
    const catId = this.selectedCategoryId();
    if (!catId) return list;

    const categories = this.state.rules().categories;
    const validIds = new Set(categories.map((c) => c.id));

    if (catId === UNCATEGORIZED_ID) {
      return list.filter((tx) => !tx.categoryId || !validIds.has(tx.categoryId));
    }

    const matchingIds = getCategoryAndDescendantIds(catId, categories);
    return list.filter((tx) => tx.categoryId !== undefined && matchingIds.has(tx.categoryId));
  }

  readonly kpis = computed(() => {
    const list = this.filteredTransactions();
    const divisor = this.amountDivisor();
    let totalIncome = 0;
    let totalExpenses = 0;
    let categorized = 0;
    const validIds = new Set(this.state.rules().categories.map((c) => c.id));

    for (const tx of list) {
      if (tx.amount >= 0) {
        totalIncome += tx.amount;
      } else {
        totalExpenses += Math.abs(tx.amount);
      }
      if (tx.categoryId && tx.categoryId !== UNCATEGORIZED_ID && validIds.has(tx.categoryId)) {
        categorized++;
      }
    }

    const totalNet = totalIncome - totalExpenses;
    const income = totalIncome / divisor;
    const expenses = totalExpenses / divisor;
    const net = totalNet / divisor;
    const savingsRate = totalIncome > 0 ? ((totalIncome - totalExpenses) / totalIncome) * 100 : 0;
    const categorizedPct = list.length > 0 ? (categorized / list.length) * 100 : 100;

    return {
      income,
      expenses,
      net,
      totalIncome,
      totalExpenses,
      totalNet,
      savingsRate,
      categorizedPct,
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

  readonly incomeAccountBreakdown = computed<AccountFlowSummary[]>(() => {
    const byAccount = new Map<string, AccountFlowSummary>();
    for (const tx of this.filteredIncomeTransactions()) {
      this.accumulateAccountSummary(byAccount, tx);
    }
    return this.finalizeAccountSummaries(byAccount, this.amountDivisor());
  });

  readonly interAccountAccountBreakdown = computed<AccountFlowSummary[]>(() => {
    const byAccount = new Map<string, AccountFlowSummary>();
    for (const tx of this.filteredInterAccountTransactions()) {
      this.accumulateAccountSummary(byAccount, tx);
    }
    return this.finalizeAccountSummaries(byAccount, this.amountDivisor());
  });

  /** Tranches du Donut Dépenses : regroupées par Niveau 1 ou détaillées par Niveau 2 selon `chartLevel()` */
  readonly expenseSlices = computed<CategorySlice[]>(() =>
    this.buildCategorySlices(
      this.periodTransactions().filter((tx) => tx.amount < 0),
    ),
  );

  /** Tranches du Donut Rentrées : regroupées par Niveau 1 ou détaillées par Niveau 2 selon `chartLevel()` */
  readonly incomeSlices = computed<CategorySlice[]>(() =>
    this.buildCategorySlices(this.periodIncomeTransactions()),
  );

  /** Tranches du Donut Intercomptes : volume cumulé par libellé de règle / contrepartie */
  readonly interAccountSlices = computed<InterAccountSlice[]>(() => {
    const list = this.periodInterAccountTransactions();
    const divisor = this.amountDivisor();
    const grouped = new Map<
      string,
      { inflows: number; outflows: number; volume: number; count: number }
    >();
    let grandVolume = 0;

    for (const tx of list) {
      const label = this.getInterAccountGroupLabel(tx);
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

  private buildCategorySlices(list: Transaction[]): CategorySlice[] {
    const catMap = this.state.categoryMap();
    const level = this.chartLevel();
    const divisor = this.amountDivisor();
    const totals = new Map<string, { total: number; count: number }>();
    let grandTotal = 0;

    for (const tx of list) {
      let bucketId = UNCATEGORIZED_ID;
      if (tx.categoryId && catMap.has(tx.categoryId)) {
        if (level === 1) {
          bucketId = getLevel1Category(tx.categoryId, catMap)?.id ?? tx.categoryId;
        } else {
          bucketId = tx.categoryId;
        }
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
      .map(([categoryId, data]) => {
        const name =
          categoryId === UNCATEGORIZED_ID
            ? 'Non catégorisé'
            : level === 2
              ? getCategoryFullLabel(categoryId, catMap)
              : (catMap.get(categoryId)?.name ?? 'Non catégorisé');

        const color =
          categoryId === UNCATEGORIZED_ID
            ? '#cbd5e1'
            : getCategoryEffectiveColor(categoryId, catMap, '#cbd5e1');

        return {
          categoryId,
          name,
          color,
          total: Math.round((data.total / divisor) * 100) / 100,
          count: data.count,
          sharePct: grandTotal > 0 ? (data.total / grandTotal) * 100 : 0,
        };
      })
      .sort((a, b) => b.total - a.total);
  }

  /** Détail des sous-catégories pour la catégorie de niveau 1 sélectionnée (Dépenses) */
  readonly activeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.buildSubcategoryBreakdown(
      this.periodTransactions().filter((tx) => tx.amount < 0),
    ),
  );

  /** Détail des sous-catégories pour la catégorie de niveau 1 sélectionnée (Rentrées) */
  readonly activeIncomeSubcategoryBreakdown = computed<CategorySlice[]>(() =>
    this.buildSubcategoryBreakdown(this.periodIncomeTransactions()),
  );

  private buildSubcategoryBreakdown(list: Transaction[]): CategorySlice[] {
    if (this.chartLevel() !== 1) return [];
    const parentId = this.activeLevel1Id();
    if (!parentId) return [];

    const categories = this.state.rules().categories;
    const catMap = this.state.categoryMap();
    const divisor = this.amountDivisor();
    const children = categories.filter((c) => c.parentId === parentId);
    if (children.length === 0) return [];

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

  readonly monthlyGroupingLevel = computed<1 | 2>(() => {
    if (this.chartLevel() === 2) return 2;
    if (this.activeLevel1Id()) return 2;
    return 1;
  });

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

  private extractSortedMonths(list: Transaction[]): string[] {
    const months = new Set<string>();
    for (const tx of list) {
      months.add(tx.date.slice(0, 7));
    }
    return Array.from(months).sort();
  }

  readonly topMerchants = computed<TopMerchant[]>(() =>
    this.buildTopCounterparties(this.filteredTransactions().filter((tx) => tx.amount < 0)),
  );

  readonly topIncomeSources = computed<TopMerchant[]>(() =>
    this.buildTopCounterparties(this.filteredIncomeTransactions()),
  );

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

  constructor() {
    // Initialise automatiquement l'année/mois sur la transaction la plus récente
    effect(() => {
      const txs = this.state.transactions();
      if (!this.initializedYearFromData && txs.length > 0) {
        this.initializedYearFromData = true;
        const latestDate = txs.reduce(
          (max, tx) => (tx.date > max ? tx.date : max),
          txs[0].date,
        );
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

    // Met à jour le Donut Chart selon l'onglet actif
    effect(() => {
      const tab = this.activeTab();
      const canvasEl = this.donutCanvas()?.nativeElement;
      const isAvg = this.isMonthlyAverageMode();
      const dark = this.theme.isDark();

      if (tab === 'interaccount') {
        const slices = this.interAccountSlices();
        const activeGroup = this.selectedInterAccountGroup();
        if (!canvasEl || slices.length === 0) {
          this.donutChart?.destroy();
          this.donutChart = null;
          return;
        }

        this.donutChart?.destroy();
        this.donutChart = new Chart(canvasEl, {
          type: 'doughnut',
          data: {
            labels: slices.map((s) => s.name),
            datasets: [
              {
                data: slices.map((s) => s.totalVolume),
                backgroundColor: slices.map((s) =>
                  !activeGroup || s.key === activeGroup ? s.color : `${s.color}44`,
                ),
                borderColor: dark ? '#0f172a' : '#ffffff',
                borderWidth: 2,
                hoverOffset: 8,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '64%',
            onClick: (_event, elements) => {
              if (elements.length > 0) {
                const clicked = slices[elements[0].index];
                if (clicked) {
                  this.toggleInterAccountSlice(clicked.key);
                }
              }
            },
            plugins: {
              legend: { display: false },
              tooltip: {
                callbacks: {
                  label: (ctx) => {
                    const val = Number(ctx.raw ?? 0);
                    const pct = slices[ctx.dataIndex]?.sharePct ?? 0;
                    const unit = isAvg ? ' €/mois' : ' €';
                    return ` ${ctx.label}: ${val.toFixed(2)}${unit} (${pct.toFixed(1)} %)`;
                  },
                },
              },
            },
          },
        });
        return;
      }

      const slices = tab === 'income' ? this.incomeSlices() : this.expenseSlices();
      const activeCat = this.selectedCategoryId();
      const activeL1 = this.activeLevel1Id();
      const level = this.chartLevel();

      if (!canvasEl || slices.length === 0) {
        this.donutChart?.destroy();
        this.donutChart = null;
        return;
      }

      this.donutChart?.destroy();
      this.donutChart = new Chart(canvasEl, {
        type: 'doughnut',
        data: {
          labels: slices.map((s) => s.name),
          datasets: [
            {
              data: slices.map((s) => s.total),
              backgroundColor: slices.map((s) => {
                if (!activeCat) return s.color;
                const matches =
                  s.categoryId === activeCat || (level === 1 && s.categoryId === activeL1);
                return matches ? s.color : `${s.color}44`;
              }),
              borderColor: dark ? '#0f172a' : '#ffffff',
              borderWidth: 2,
              hoverOffset: 8,
            },
          ],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          cutout: '64%',
          onClick: (_event, elements) => {
            if (elements.length > 0) {
              const idx = elements[0].index;
              const clicked = slices[idx];
              if (clicked) {
                this.toggleCategorySlice(clicked.categoryId);
              }
            }
          },
          plugins: {
            legend: { display: false },
            tooltip: {
              callbacks: {
                label: (ctx) => {
                  const val = Number(ctx.raw ?? 0);
                  const pct = slices[ctx.dataIndex]?.sharePct ?? 0;
                  const unit = isAvg ? ' €/mois' : ' €';
                  return ` ${ctx.label}: ${val.toFixed(2)}${unit} (${pct.toFixed(1)} %)`;
                },
              },
            },
          },
        },
      });
    });

    // Met à jour le graphique mensuel selon l'onglet actif
    effect(() => {
      const tab = this.activeTab();
      const canvasEl = this.monthlyCanvas()?.nativeElement;
      const isAvg = this.isMonthlyAverageMode();
      const dark = this.theme.isDark();
      const textColor = dark ? '#94a3b8' : '#475569';
      const gridColor = dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)';

      if (tab === 'interaccount') {
        const months = this.interAccountMonthlyLabels();
        const txs = this.filteredInterAccountTransactions();
        const kpi = this.interAccountKpis();

        if (!canvasEl || months.length === 0) {
          this.monthlyChart?.destroy();
          this.monthlyChart = null;
          return;
        }

        const inflowsByMonth = new Map<string, number>();
        const outflowsByMonth = new Map<string, number>();
        for (const tx of txs) {
          const ym = tx.date.slice(0, 7);
          if (tx.amount >= 0) {
            inflowsByMonth.set(ym, (inflowsByMonth.get(ym) ?? 0) + tx.amount);
          } else {
            outflowsByMonth.set(ym, (outflowsByMonth.get(ym) ?? 0) + Math.abs(tx.amount));
          }
        }

        const datasets: any[] = [
          {
            type: 'bar' as const,
            label: 'Entrées intercompte',
            data: months.map((m) => Math.round((inflowsByMonth.get(m) ?? 0) * 100) / 100),
            backgroundColor: '#10b981',
            borderRadius: 4,
            order: 2,
          },
          {
            type: 'bar' as const,
            label: 'Sorties intercompte',
            data: months.map((m) => Math.round((outflowsByMonth.get(m) ?? 0) * 100) / 100),
            backgroundColor: '#0284c7',
            borderRadius: 4,
            order: 2,
          },
        ];

        if (isAvg) {
          if (kpi.inflows > 0) {
            datasets.push({
              type: 'line' as const,
              label: 'Moy. entrées / mois',
              data: months.map(() => Math.round(kpi.inflows * 100) / 100),
              borderColor: '#059669',
              backgroundColor: '#059669',
              borderWidth: 2,
              borderDash: [6, 4],
              pointRadius: 0,
              pointHoverRadius: 4,
              fill: false,
              order: 0,
            });
          }
          if (kpi.outflows > 0) {
            datasets.push({
              type: 'line' as const,
              label: 'Moy. sorties / mois',
              data: months.map(() => Math.round(kpi.outflows * 100) / 100),
              borderColor: '#0369a1',
              backgroundColor: '#0369a1',
              borderWidth: 2,
              borderDash: [6, 4],
              pointRadius: 0,
              pointHoverRadius: 4,
              fill: false,
              order: 0,
            });
          }
        }

        this.monthlyChart?.destroy();
        this.monthlyChart = new Chart(canvasEl, {
          type: 'bar',
          data: { labels: months, datasets },
          options: this.buildMonthlyChartOptions(textColor, gridColor, false),
        });
        return;
      }

      if (tab === 'income') {
        const months = this.incomeMonthlyLabels();
        const txs = this.filteredIncomeTransactions();
        const catMap = this.state.categoryMap();
        const groupLevel = this.monthlyGroupingLevel();
        const kpi = this.incomeKpis();

        if (!canvasEl || months.length === 0) {
          this.monthlyChart?.destroy();
          this.monthlyChart = null;
          return;
        }

        const catTotals = new Map<string, Map<string, number>>();
        for (const tx of txs) {
          const ym = tx.date.slice(0, 7);
          let cid = UNCATEGORIZED_ID;
          if (tx.categoryId && catMap.has(tx.categoryId)) {
            cid =
              groupLevel === 1
                ? (getLevel1Category(tx.categoryId, catMap)?.id ?? tx.categoryId)
                : tx.categoryId;
          }
          let map = catTotals.get(cid);
          if (!map) {
            map = new Map<string, number>();
            catTotals.set(cid, map);
          }
          map.set(ym, (map.get(ym) ?? 0) + tx.amount);
        }

        const barDatasets = Array.from(catTotals.entries()).map(([cid, monthMap]) => {
          const label =
            cid === UNCATEGORIZED_ID
              ? 'Non catégorisé'
              : groupLevel === 2
                ? getCategoryFullLabel(cid, catMap)
                : (catMap.get(cid)?.name ?? 'Non catégorisé');

          const color =
            cid === UNCATEGORIZED_ID
              ? '#cbd5e1'
              : getCategoryEffectiveColor(cid, catMap, '#10b981');

          return {
            type: 'bar' as const,
            label,
            data: months.map((m) => Math.round((monthMap.get(m) ?? 0) * 100) / 100),
            backgroundColor: color,
            borderRadius: 4,
            stack: 'income',
            order: 2,
          };
        });

        const avgDatasets =
          isAvg && kpi.income > 0
            ? [
              {
                type: 'line' as const,
                label: 'Moy. rentrées / mois',
                data: months.map(() => Math.round(kpi.income * 100) / 100),
                borderColor: '#059669',
                backgroundColor: '#059669',
                borderWidth: 2,
                borderDash: [6, 4],
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                stack: 'avg-income-line',
                order: 0,
              },
            ]
            : [];

        this.monthlyChart?.destroy();
        this.monthlyChart = new Chart(canvasEl, {
          type: 'bar',
          data: {
            labels: months,
            datasets: [...barDatasets, ...avgDatasets],
          },
          options: this.buildMonthlyChartOptions(textColor, gridColor, true),
        });
        return;
      }

      // Onglet Dépenses (comportement original)
      const months = this.monthlyLabels();
      const txs = this.filteredTransactions();
      const catMap = this.state.categoryMap();
      const groupLevel = this.monthlyGroupingLevel();
      const kpi = this.kpis();

      if (!canvasEl || months.length === 0) {
        this.monthlyChart?.destroy();
        this.monthlyChart = null;
        return;
      }

      const incomeByMonth = new Map<string, number>();
      const catTotals = new Map<string, Map<string, number>>();

      for (const tx of txs) {
        const ym = tx.date.slice(0, 7);
        if (tx.amount >= 0) {
          incomeByMonth.set(ym, (incomeByMonth.get(ym) ?? 0) + tx.amount);
        } else {
          let cid = UNCATEGORIZED_ID;
          if (tx.categoryId && catMap.has(tx.categoryId)) {
            cid =
              groupLevel === 1
                ? (getLevel1Category(tx.categoryId, catMap)?.id ?? tx.categoryId)
                : tx.categoryId;
          }
          let map = catTotals.get(cid);
          if (!map) {
            map = new Map<string, number>();
            catTotals.set(cid, map);
          }
          map.set(ym, (map.get(ym) ?? 0) + Math.abs(tx.amount));
        }
      }

      const barDatasets = Array.from(catTotals.entries()).map(([cid, monthMap]) => {
        const label =
          cid === UNCATEGORIZED_ID
            ? 'Non catégorisé'
            : groupLevel === 2
              ? getCategoryFullLabel(cid, catMap)
              : (catMap.get(cid)?.name ?? 'Non catégorisé');

        const color =
          cid === UNCATEGORIZED_ID
            ? '#cbd5e1'
            : getCategoryEffectiveColor(cid, catMap, '#cbd5e1');

        return {
          type: 'bar' as const,
          label,
          data: months.map((m) => Math.round((monthMap.get(m) ?? 0) * 100) / 100),
          backgroundColor: color,
          borderRadius: 4,
          stack: 'expenses',
          order: 2,
        };
      });

      const incomeDataset = {
        type: 'line' as const,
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

      const avgLineDatasets = isAvg
        ? [
          {
            type: 'line' as const,
            label: 'Moy. dépenses / mois',
            data: months.map(() => Math.round(kpi.expenses * 100) / 100),
            borderColor: '#f43f5e',
            backgroundColor: '#f43f5e',
            borderWidth: 2,
            borderDash: [6, 4],
            pointRadius: 0,
            pointHoverRadius: 4,
            fill: false,
            stack: 'avg-expenses-line',
            order: 0,
          },
          ...(kpi.income > 0
            ? [
              {
                type: 'line' as const,
                label: 'Moy. revenus / mois',
                data: months.map(() => Math.round(kpi.income * 100) / 100),
                borderColor: '#059669',
                backgroundColor: '#059669',
                borderWidth: 2,
                borderDash: [6, 4],
                pointRadius: 0,
                pointHoverRadius: 4,
                fill: false,
                stack: 'avg-income-line',
                order: 0,
              },
            ]
            : []),
        ]
        : [];

      this.monthlyChart?.destroy();
      this.monthlyChart = new Chart(canvasEl, {
        type: 'bar',
        data: {
          labels: months,
          datasets: [...barDatasets, incomeDataset, ...avgLineDatasets],
        },
        options: this.buildMonthlyChartOptions(textColor, gridColor, true),
      });
    });
  }

  private buildMonthlyChartOptions(textColor: string, gridColor: string, stacked: boolean) {
    return {
      responsive: true,
      maintainAspectRatio: false,
      interaction: {
        mode: 'index' as const,
        intersect: false,
      },
      scales: {
        x: {
          stacked,
          ticks: { color: textColor },
          grid: { display: false },
        },
        y: {
          stacked,
          ticks: {
            color: textColor,
            callback: (val: string | number) => `${val} €`,
          },
          grid: { color: gridColor },
        },
      },
      plugins: {
        legend: {
          position: 'bottom' as const,
          labels: {
            color: textColor,
            boxWidth: 10,
            usePointStyle: true,
            font: { size: 11 },
          },
        },
        tooltip: {
          callbacks: {
            label: (ctx: { dataset: { label?: string }; raw: unknown }) =>
              ` ${ctx.dataset.label}: ${Number(ctx.raw ?? 0).toFixed(2)} €`,
          },
        },
      },
    };
  }

  private accumulateAccountSummary(map: Map<string, AccountFlowSummary>, tx: Transaction): void {
    const iban = tx.accountIban?.trim() || '__missing__';
    const tag = this.state.getTransactionFileTag(tx);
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

  private finalizeAccountSummaries(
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

  ngOnDestroy(): void {
    this.donutChart?.destroy();
    this.monthlyChart?.destroy();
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
        const [yStr, mStr] = this.selectedMonth().split('-');
        const y = Number(yStr);
        const m = Number(mStr);
        if (!Number.isFinite(y) || !Number.isFinite(m)) return;
        const shifted = new Date(Date.UTC(y, m - 1 + delta, 1));
        const nextYear = shifted.getUTCFullYear();
        const nextMonth = shifted.getUTCMonth() + 1;
        this.selectedMonth.set(`${nextYear}-${String(nextMonth).padStart(2, '0')}`);
        this.selectedYear.set(nextYear);
        this.selectedQuarter.set(Math.floor((nextMonth - 1) / 3) + 1);
        break;
      }
      case 'last12m_avg': {
        const [yStr, mStr] = this.rollingAnchorMonth().split('-');
        const y = Number(yStr);
        const m = Number(mStr);
        if (!Number.isFinite(y) || !Number.isFinite(m)) return;
        const shifted = new Date(Date.UTC(y, m - 1 + delta, 1));
        const nextYear = shifted.getUTCFullYear();
        const nextMonth = shifted.getUTCMonth() + 1;
        this.rollingAnchorMonth.set(`${nextYear}-${String(nextMonth).padStart(2, '0')}`);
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

  isSliceHighlighted(sliceCategoryId: string): boolean {
    const active = this.selectedCategoryId();
    if (!active) return false;
    if (active === sliceCategoryId) return true;
    return this.chartLevel() === 1 && this.activeLevel1Id() === sliceCategoryId;
  }

  getInterAccountGroupLabel(tx: Transaction): string {
    const matchedRule = this.engine.findMatchingInterAccountRule(tx, this.state.rules());
    if (matchedRule?.label?.trim()) {
      return matchedRule.label.trim();
    }
    const ibanGroup = this.state.getIbanGroupForIban(tx.counterpartyIban);
    if (ibanGroup?.name) {
      return ibanGroup.name;
    }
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

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  getPreview(tx: Transaction) {
    return parseTransactionPreview(tx);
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
