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
import { ThemeService } from '../../core/services/theme.service';
import {
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  getCategoryAndDescendantIds,
  getCategoryEffectiveColor,
  getCategoryFullLabel,
  getLevel1Category,
  isInternalTransferCategory,
} from '../../models';

export type PeriodMode = 'month' | 'quarter' | 'year' | 'last12m_avg' | 'all' | 'custom';

export interface RollingYearWindow {
  from: string;
  to: string;
  monthsDivisor: number;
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

interface TopMerchant {
  name: string;
  total: number;
  count: number;
  sharePct: number;
  ibanGroupCount?: number;
}

@Component({
  selector: 'app-dashboard',
  standalone: true,
  imports: [CurrencyPipe, DecimalPipe, FormsModule, RouterLink],
  template: `
    <div class="space-y-6">
      <!-- En-tête + Filtres globaux -->
      <div class="flex flex-col gap-4 lg:flex-row lg:items-end lg:justify-between">
        <div>
          <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Tableau de bord</h1>
          <p class="mt-0.5 flex flex-wrap items-center gap-x-2 text-sm text-slate-500 dark:text-slate-400">
            <span>{{ periodLabel() }} · {{ filteredTransactions().length }} opération(s)</span>
            @if (state.ignoredCount() > 0) {
              <span>·</span>
              <a
                routerLink="/settings"
                class="text-xs font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                {{ state.ignoredCount() }} transfert(s) ignoré(s)
              </a>
            }
          </p>
        </div>

        <!-- Barre de filtres -->
        <div
          class="flex flex-wrap items-center gap-2 rounded-2xl border border-slate-200 bg-white p-2.5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          <select
            [ngModel]="periodMode()"
            (ngModelChange)="periodMode.set($event)"
            aria-label="Type de période"
            class="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
          >
            <option value="month">Mois précis</option>
            <option value="quarter">Trimestre</option>
            <option value="year">Année complète</option>
            <option value="last12m_avg">Moyenne par mois (dernière année)</option>
            <option value="all">Tout l’historique</option>
            <option value="custom">Plage personnalisée</option>
          </select>

          @switch (periodMode()) {
            @case ('month') {
              <input
                type="month"
                [ngModel]="selectedMonth()"
                (ngModelChange)="selectedMonth.set($event)"
                class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            }
            @case ('quarter') {
              <select
                [ngModel]="selectedQuarter()"
                (ngModelChange)="selectedQuarter.set(+$event)"
                class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                <option [value]="1">T1 (Jan–Mar)</option>
                <option [value]="2">T2 (Avr–Juin)</option>
                <option [value]="3">T3 (Juil–Sep)</option>
                <option [value]="4">T4 (Oct–Déc)</option>
              </select>
              <select
                [ngModel]="selectedYear()"
                (ngModelChange)="selectedYear.set(+$event)"
                class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                @for (y of availableYears(); track y) {
                  <option [value]="y">{{ y }}</option>
                }
              </select>
            }
            @case ('year') {
              <select
                [ngModel]="selectedYear()"
                (ngModelChange)="selectedYear.set(+$event)"
                class="rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              >
                @for (y of availableYears(); track y) {
                  <option [value]="y">{{ y }}</option>
                }
              </select>
            }
            @case ('last12m_avg') {
              <span
                class="rounded-xl border border-indigo-200 bg-indigo-50/70 px-2.5 py-1.5 text-xs font-medium text-indigo-700 dark:border-indigo-900/70 dark:bg-indigo-950/60 dark:text-indigo-300"
              >
                {{ rollingYearBadge() }}
              </span>
            }
            @case ('custom') {
              <input
                type="date"
                [ngModel]="customFrom()"
                (ngModelChange)="customFrom.set($event)"
                class="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
              <span class="text-xs text-slate-400">→</span>
              <input
                type="date"
                [ngModel]="customTo()"
                (ngModelChange)="customTo.set($event)"
                class="rounded-xl border border-slate-200 bg-white px-2 py-1.5 text-xs text-slate-800 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-100"
              />
            }
          }

          <label
            class="ml-1 inline-flex cursor-pointer items-center gap-2 rounded-xl border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
          >
            <input
              type="checkbox"
              [ngModel]="excludeInternalTransfers()"
              (ngModelChange)="excludeInternalTransfers.set($event)"
              class="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
            />
            Exclure transferts internes
          </label>
        </div>
      </div>

      @if (state.activeTransactions().length === 0) {
        <div
          class="rounded-3xl border border-dashed border-slate-300 bg-white p-12 text-center dark:border-slate-700 dark:bg-slate-900"
        >
          <h2 class="text-lg font-semibold text-slate-900 dark:text-white">
            Aucune transaction active dans ce projet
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

        <!-- Répartition par compte / tag & diagnostic des transferts exclus -->
        @if (
          revenueBreakdown().accounts.length > 0 ||
          revenueBreakdown().excludedInflowsByTransferRuleCount > 0 ||
          revenueBreakdown().excludedOutflowsByTransferRuleCount > 0 ||
          revenueBreakdown().excludedInflowsByInternalCategoryCount > 0 ||
          revenueBreakdown().excludedOutflowsByInternalCategoryCount > 0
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

              <div class="flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                @if (
                  revenueBreakdown().excludedInflowsByTransferRuleCount > 0 ||
                  revenueBreakdown().excludedOutflowsByTransferRuleCount > 0
                ) {
                  <a
                    routerLink="/transactions"
                    [queryParams]="ignoredTransfersQueryParams()"
                    class="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-2.5 py-1 font-medium text-slate-700 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-200 dark:hover:bg-slate-700"
                    title="Voir uniquement ces transferts ignorés dans Transactions"
                  >
                    <span>Transferts ignorés exclus :</span>
                    @if (revenueBreakdown().excludedInflowsByTransferRuleCount > 0) {
                      <strong class="tabular-nums text-emerald-700 dark:text-emerald-400">
                        +{{ revenueBreakdown().excludedInflowsByTransferRuleTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                    }
                    @if (
                      revenueBreakdown().excludedInflowsByTransferRuleCount > 0 &&
                      revenueBreakdown().excludedOutflowsByTransferRuleCount > 0
                    ) {
                      <span class="opacity-40">/</span>
                    }
                    @if (revenueBreakdown().excludedOutflowsByTransferRuleCount > 0) {
                      <strong class="tabular-nums text-rose-700 dark:text-rose-400">
                        -{{ revenueBreakdown().excludedOutflowsByTransferRuleTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                    }
                  </a>
                }
                @if (
                  revenueBreakdown().excludedInflowsByInternalCategoryCount > 0 ||
                  revenueBreakdown().excludedOutflowsByInternalCategoryCount > 0
                ) {
                  <span
                    class="inline-flex items-center gap-1.5 rounded-lg bg-amber-50 px-2.5 py-1 font-medium text-amber-800 dark:bg-amber-950/60 dark:text-amber-300"
                  >
                    <span>Cat. transfert interne exclues :</span>
                    @if (revenueBreakdown().excludedInflowsByInternalCategoryCount > 0) {
                      <strong class="tabular-nums">
                        +{{ revenueBreakdown().excludedInflowsByInternalCategoryTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                    }
                    @if (revenueBreakdown().excludedOutflowsByInternalCategoryCount > 0) {
                      <strong class="tabular-nums">
                        -{{ revenueBreakdown().excludedOutflowsByInternalCategoryTotal | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </strong>
                    }
                  </span>
                }
              </div>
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
    </div>
  `,
})
export class DashboardComponent implements OnDestroy {
  readonly state = inject(BudgetStateService);
  private readonly theme = inject(ThemeService);
  private readonly router = inject(Router);

  readonly donutCanvas = viewChild<ElementRef<HTMLCanvasElement>>('donutCanvas');
  readonly monthlyCanvas = viewChild<ElementRef<HTMLCanvasElement>>('monthlyCanvas');

  readonly periodMode = signal<PeriodMode>('year');
  readonly selectedYear = signal<number>(new Date().getFullYear());
  readonly selectedQuarter = signal<number>(Math.floor(new Date().getMonth() / 3) + 1);
  readonly selectedMonth = signal<string>(new Date().toISOString().slice(0, 7));
  readonly customFrom = signal<string>(`${new Date().getFullYear()}-01-01`);
  readonly customTo = signal<string>(new Date().toISOString().slice(0, 10));
  readonly excludeInternalTransfers = signal<boolean>(true);
  readonly selectedCategoryId = signal<string | null>(null);
  readonly chartLevel = signal<1 | 2>(1);

  private donutChart: Chart | null = null;
  private monthlyChart: Chart | null = null;
  private initializedYearFromData = false;

  readonly availableYears = computed(() => {
    const years = new Set<number>([new Date().getFullYear()]);
    for (const tx of this.state.activeTransactions()) {
      const y = Number(tx.date.slice(0, 4));
      if (Number.isFinite(y) && y > 1990) years.add(y);
    }
    return Array.from(years).sort((a, b) => b - a);
  });

  readonly isMonthlyAverageMode = computed(() => this.periodMode() === 'last12m_avg');

  readonly rollingYearWindow = computed<RollingYearWindow>(() => {
    const dates = this.state.activeTransactions().map((tx) => tx.date);
    return computeRollingYearWindow(dates);
  });

  readonly rollingYearBadge = computed(() => {
    const win = this.rollingYearWindow();
    return `${formatIsoDateFr(win.from)} → ${formatIsoDateFr(win.to)} · ÷ ${win.monthsDivisor} mois`;
  });

  readonly amountDivisor = computed<number>(() =>
    this.isMonthlyAverageMode() ? this.rollingYearWindow().monthsDivisor : 1,
  );

  readonly periodLabel = computed(() => {
    switch (this.periodMode()) {
      case 'month':
        return `Mois ${this.selectedMonth()}`;
      case 'quarter':
        return `Trimestre T${this.selectedQuarter()} ${this.selectedYear()}`;
      case 'year':
        return `Année ${this.selectedYear()}`;
      case 'last12m_avg': {
        const win = this.rollingYearWindow();
        return `Moyenne / mois (${formatIsoDateFr(win.from)} → ${formatIsoDateFr(win.to)}, ÷ ${win.monthsDivisor} mois)`;
      }
      case 'custom':
        return `Du ${this.customFrom()} au ${this.customTo()}`;
      case 'all':
      default:
        return 'Tout l’historique';
    }
  });

  /** Transactions actives (hors transferts ignorés) filtrées par période + transferts internes, triées par date */
  readonly periodTransactions = computed<Transaction[]>(() => {
    const all = this.state.activeTransactions();
    const excludeTransfers = this.excludeInternalTransfers();
    const catMap = this.state.categoryMap();
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;

    return all
      .filter((tx) => {
        if (excludeTransfers && isInternalTransferCategory(tx.categoryId, catMap)) {
          return false;
        }
        return this.matchesSelectedPeriod(tx, mode, rollingWin);
      })
      .sort(compareTransactionsByDateDesc);
  });

  /** Répartition des revenus & dépenses par compte/tag + transferts exclus sur la période active */
  readonly revenueBreakdown = computed(() => {
    const mode = this.periodMode();
    const rollingWin = mode === 'last12m_avg' ? this.rollingYearWindow() : null;
    const excludeTransfers = this.excludeInternalTransfers();
    const catMap = this.state.categoryMap();
    const divisor = this.amountDivisor();

    const byAccount = new Map<
      string,
      { key: string; label: string; color: string; income: number; expenses: number; count: number }
    >();
    let excludedInflowsByTransferRuleTotal = 0;
    let excludedInflowsByTransferRuleCount = 0;
    let excludedOutflowsByTransferRuleTotal = 0;
    let excludedOutflowsByTransferRuleCount = 0;
    let excludedInflowsByInternalCategoryTotal = 0;
    let excludedInflowsByInternalCategoryCount = 0;
    let excludedOutflowsByInternalCategoryTotal = 0;
    let excludedOutflowsByInternalCategoryCount = 0;

    for (const tx of this.state.transactions()) {
      if (!this.matchesSelectedPeriod(tx, mode, rollingWin)) continue;

      if (tx.ignoredTransfer) {
        if (tx.amount >= 0) {
          excludedInflowsByTransferRuleTotal += tx.amount;
          excludedInflowsByTransferRuleCount++;
        } else {
          excludedOutflowsByTransferRuleTotal += Math.abs(tx.amount);
          excludedOutflowsByTransferRuleCount++;
        }
        continue;
      }

      if (excludeTransfers && isInternalTransferCategory(tx.categoryId, catMap)) {
        if (tx.amount >= 0) {
          excludedInflowsByInternalCategoryTotal += tx.amount;
          excludedInflowsByInternalCategoryCount++;
        } else {
          excludedOutflowsByInternalCategoryTotal += Math.abs(tx.amount);
          excludedOutflowsByInternalCategoryCount++;
        }
        continue;
      }

      const iban = tx.accountIban?.trim() || '__missing__';
      const tag = this.state.getTransactionFileTag(tx);
      const prev = byAccount.get(iban);
      if (prev) {
        if (tx.amount >= 0) prev.income += tx.amount;
        else prev.expenses += Math.abs(tx.amount);
        prev.count++;
      } else {
        byAccount.set(iban, {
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

    return {
      accounts: Array.from(byAccount.values())
        .map((a) => ({
          ...a,
          income: a.income / divisor,
          expenses: a.expenses / divisor,
        }))
        .sort((a, b) => b.income + b.expenses - (a.income + a.expenses)),
      excludedInflowsByTransferRuleTotal: excludedInflowsByTransferRuleTotal / divisor,
      excludedInflowsByTransferRuleCount,
      excludedOutflowsByTransferRuleTotal: excludedOutflowsByTransferRuleTotal / divisor,
      excludedOutflowsByTransferRuleCount,
      excludedInflowsByInternalCategoryTotal: excludedInflowsByInternalCategoryTotal / divisor,
      excludedInflowsByInternalCategoryCount,
      excludedOutflowsByInternalCategoryTotal: excludedOutflowsByInternalCategoryTotal / divisor,
      excludedOutflowsByInternalCategoryCount,
    };
  });

  /** Paramètres de lien vers Transactions pour n'afficher que les transferts ignorés de la période active */
  readonly ignoredTransfersQueryParams = computed<Record<string, string>>(() => {
    const params: Record<string, string> = { ignored: 'only' };
    switch (this.periodMode()) {
      case 'year': {
        const y = this.selectedYear();
        params['from'] = `${y}-01-01`;
        params['to'] = `${y}-12-31`;
        break;
      }
      case 'month': {
        const ym = this.selectedMonth();
        const [yStr, mStr] = ym.split('-');
        const y = Number(yStr);
        const m = Number(mStr);
        if (Number.isFinite(y) && Number.isFinite(m) && m >= 1 && m <= 12) {
          const lastDay = new Date(Date.UTC(y, m, 0)).getUTCDate();
          params['from'] = `${ym}-01`;
          params['to'] = `${ym}-${String(lastDay).padStart(2, '0')}`;
        }
        break;
      }
      case 'quarter': {
        const y = this.selectedYear();
        const q = this.selectedQuarter();
        const startMonth = (q - 1) * 3 + 1;
        const endMonth = q * 3;
        const lastDay = new Date(Date.UTC(y, endMonth, 0)).getUTCDate();
        params['from'] = `${y}-${String(startMonth).padStart(2, '0')}-01`;
        params['to'] = `${y}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`;
        break;
      }
      case 'last12m_avg': {
        const win = this.rollingYearWindow();
        params['from'] = win.from;
        params['to'] = win.to;
        break;
      }
      case 'custom': {
        if (this.customFrom()) params['from'] = this.customFrom();
        if (this.customTo()) params['to'] = this.customTo();
        break;
      }
      case 'all':
      default:
        break;
    }
    return params;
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
  readonly filteredTransactions = computed<Transaction[]>(() => {
    const catId = this.selectedCategoryId();
    const list = this.periodTransactions();
    if (!catId) return list;

    const categories = this.state.rules().categories;
    const validIds = new Set(categories.map((c) => c.id));

    if (catId === UNCATEGORIZED_ID) {
      return list.filter((tx) => !tx.categoryId || !validIds.has(tx.categoryId));
    }

    const matchingIds = getCategoryAndDescendantIds(catId, categories);
    return list.filter((tx) => tx.categoryId !== undefined && matchingIds.has(tx.categoryId));
  });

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

  /** Tranches du Donut : regroupées par Niveau 1 ou détaillées par Niveau 2 selon `chartLevel()` */
  readonly expenseSlices = computed<CategorySlice[]>(() => {
    const list = this.periodTransactions();
    const catMap = this.state.categoryMap();
    const level = this.chartLevel();
    const divisor = this.amountDivisor();
    const totals = new Map<string, { total: number; count: number }>();
    let grandTotal = 0;

    for (const tx of list) {
      if (tx.amount >= 0) continue;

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
  });

  /** Détail des sous-catégories pour la catégorie de niveau 1 sélectionnée (en mode Niveau 1) */
  readonly activeSubcategoryBreakdown = computed<CategorySlice[]>(() => {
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

    for (const tx of this.periodTransactions()) {
      if (tx.amount >= 0 || !tx.categoryId || !validSet.has(tx.categoryId)) continue;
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
  });

  readonly monthlyGroupingLevel = computed<1 | 2>(() => {
    if (this.chartLevel() === 2) return 2;
    if (this.activeLevel1Id()) return 2;
    return 1;
  });

  readonly monthlyGroupingLabel = computed(() =>
    this.monthlyGroupingLevel() === 1 ? 'niveau 1' : 'niveau 2 / sous-catégories',
  );

  readonly monthlyLabels = computed<string[]>(() => {
    const months = new Set<string>();
    for (const tx of this.filteredTransactions()) {
      months.add(tx.date.slice(0, 7));
    }
    return Array.from(months).sort();
  });

  readonly topMerchants = computed<TopMerchant[]>(() => {
    const list = this.filteredTransactions();
    const divisor = this.amountDivisor();
    const byMerchant = new Map<string, { total: number; count: number; ibanGroupCount?: number }>();

    for (const tx of list) {
      if (tx.amount >= 0) continue;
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
  });

  constructor() {
    // Initialise automatiquement l'année/mois sur la transaction la plus récente
    effect(() => {
      const txs = this.state.activeTransactions();
      if (!this.initializedYearFromData && txs.length > 0) {
        this.initializedYearFromData = true;
        const latestDate = txs.reduce(
          (max, tx) => (tx.date > max ? tx.date : max),
          txs[0].date,
        );
        const latestYear = Number(latestDate.slice(0, 4));
        if (Number.isFinite(latestYear)) {
          this.selectedYear.set(latestYear);
          this.selectedMonth.set(latestDate.slice(0, 7));
          this.customFrom.set(`${latestYear}-01-01`);
          this.customTo.set(latestDate);
        }
      }
    });

    // Met à jour le Donut Chart
    effect(() => {
      const canvasEl = this.donutCanvas()?.nativeElement;
      const slices = this.expenseSlices();
      const activeCat = this.selectedCategoryId();
      const activeL1 = this.activeLevel1Id();
      const level = this.chartLevel();
      const isAvg = this.isMonthlyAverageMode();
      const dark = this.theme.isDark();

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

    // Met à jour le graphique Barres empilées + Courbe Revenus
    effect(() => {
      const canvasEl = this.monthlyCanvas()?.nativeElement;
      const months = this.monthlyLabels();
      const txs = this.filteredTransactions();
      const catMap = this.state.categoryMap();
      const groupLevel = this.monthlyGroupingLevel();
      const isAvg = this.isMonthlyAverageMode();
      const kpi = this.kpis();
      const dark = this.theme.isDark();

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

      const textColor = dark ? '#94a3b8' : '#475569';
      const gridColor = dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)';

      this.monthlyChart?.destroy();
      this.monthlyChart = new Chart(canvasEl, {
        type: 'bar',
        data: {
          labels: months,
          datasets: [...barDatasets, incomeDataset, ...avgLineDatasets],
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          interaction: {
            mode: 'index',
            intersect: false,
          },
          scales: {
            x: {
              stacked: true,
              ticks: { color: textColor },
              grid: { display: false },
            },
            y: {
              stacked: true,
              ticks: {
                color: textColor,
                callback: (val) => `${val} €`,
              },
              grid: { color: gridColor },
            },
          },
          plugins: {
            legend: {
              position: 'bottom',
              labels: {
                color: textColor,
                boxWidth: 10,
                usePointStyle: true,
                font: { size: 11 },
              },
            },
            tooltip: {
              callbacks: {
                label: (ctx) => ` ${ctx.dataset.label}: ${Number(ctx.raw ?? 0).toFixed(2)} €`,
              },
            },
          },
        },
      });
    });
  }

  ngOnDestroy(): void {
    this.donutChart?.destroy();
    this.monthlyChart?.destroy();
  }

  toggleCategorySlice(categoryId: string): void {
    this.selectedCategoryId.update((curr) => (curr === categoryId ? null : categoryId));
  }

  isSliceHighlighted(sliceCategoryId: string): boolean {
    const active = this.selectedCategoryId();
    if (!active) return false;
    if (active === sliceCategoryId) return true;
    return this.chartLevel() === 1 && this.activeLevel1Id() === sliceCategoryId;
  }

  categoryLabel(categoryId: string): string {
    return this.state.getCategoryFullLabel(categoryId, 'Non catégorisé');
  }

  categoryColor(categoryId: string): string {
    return this.state.getCategoryColor(categoryId, '#94a3b8');
  }

  openTransactionsForCategory(categoryId: string): void {
    void this.router.navigate(['/transactions'], {
      queryParams: { category: categoryId },
    });
  }
}
