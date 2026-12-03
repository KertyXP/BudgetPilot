import { Component, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { CurrencyPipe, DecimalPipe, NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  BatchRuleEntry,
  CategorizationEngineService,
  ParetoGroup,
  ProposedRuleDraft,
  normalizeIban,
  normalizeSearchText,
  toCleanMerchantName,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  CATEGORY_COLOR_PALETTE,
  Category,
  CategoryTreeNode,
  FileTag,
  IbanGroup,
  IgnoredTransferRule,
  Transaction,
  TransactionPreviewInfo,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  getCategoryAncestorIds,
  getCategoryAndDescendantIds,
  parseTransactionPreview,
} from '../../models';

type ViewMode = 'list' | 'grouped';
type SortMode = 'date_desc' | 'amount_desc' | 'name_asc';
type RuleBuilderMode = 'batch' | 'single_keyword';
type RuleTargetAction = 'categorize' | 'ignore';
type IbanGroupModalMode = 'existing' | 'new';
type IgnoredFilterMode = 'exclude' | 'include' | 'only';

interface SelectedIbanPreview {
  iban: string;
  label: string;
  txCount: number;
  currentGroup: IbanGroup | null;
}

interface CategoryTreeStatNode {
  category: Category;
  depth: number;
  count: number;
  net: number;
  absTotal: number;
  children: CategoryTreeStatNode[];
}

@Component({
  selector: 'app-transactions',
  standalone: true,
  imports: [
    CurrencyPipe,
    DecimalPipe,
    NgTemplateOutlet,
    FormsModule,
    RouterLink,
    TransactionDetailModalComponent,
  ],
  template: `
    <div class="space-y-5">
      <!-- En-tête global + progression de catégorisation -->
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Transactions</h1>
              @if (state.uncategorizedCount() > 0) {
                <button
                  type="button"
                  (click)="selectCategory(UNCATEGORIZED_ID)"
                  class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 transition hover:bg-amber-200 dark:bg-amber-950 dark:text-amber-300 dark:hover:bg-amber-900/70"
                >
                  {{ state.uncategorizedCount() }} sans catégorie
                </button>
              }
              @if (state.ignoredCount() > 0) {
                <button
                  type="button"
                  (click)="toggleIgnoredTransfersView()"
                  title="Afficher ou masquer les transferts ignorés"
                  class="rounded-full px-2.5 py-0.5 text-xs font-medium transition"
                  [class]="
                    ignoredFilter() === 'only'
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
                  "
                >
                  {{ state.ignoredCount() }} transfert(s) ignoré(s)
                </button>
              }
            </div>
            <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Explorez vos transactions par catégorie, recherchez par texte (ex. « Amazon », « pharmacie »)
              et cochez plusieurs opérations pour créer un jeu de règles en une fois.
            </p>
          </div>

          <div class="flex items-center gap-4 sm:text-right">
            <div>
              <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
                Catégorisation globale
              </p>
              <p class="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
                {{ state.categorizationRate() | number: '1.0-1' }} %
              </p>
            </div>
            <a
              routerLink="/settings"
              class="shrink-0 rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold text-slate-700 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Gérer
            </a>
          </div>
        </div>

        <div class="mt-3.5 h-2 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            class="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-500"
            [style.width.%]="state.categorizationRate()"
          ></div>
        </div>
      </div>

      <!-- Layout 2 colonnes : Arbre des catégories à gauche, Transactions & règles à droite -->
      <div class="grid grid-cols-1 gap-5 lg:grid-cols-12 lg:items-start">
        <!-- PANNEAU GAUCHE : Liste des catégories -->
        <aside
          class="rounded-2xl border border-slate-200 bg-white p-3.5 shadow-xs dark:border-slate-800 dark:bg-slate-900 lg:sticky lg:top-6 lg:col-span-4 xl:col-span-3"
        >
          <!-- Filtre rapide des catégories -->
          <div class="relative mb-3">
            <svg
              class="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400"
              fill="none"
              viewBox="0 0 24 24"
              stroke="currentColor"
              stroke-width="2"
            >
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
              />
            </svg>
            <input
              type="search"
              [ngModel]="categoryFilterText()"
              (ngModelChange)="categoryFilterText.set($event)"
              placeholder="Filtrer les catégories…"
              aria-label="Filtrer les catégories"
              class="w-full rounded-xl border border-slate-200 bg-slate-50 py-1.5 pl-8 pr-3 text-xs text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
            />
          </div>

          <!-- Tags spéciaux : Sans catégorie + Toutes -->
          <div class="space-y-1.5">
            <button
              type="button"
              (click)="selectCategory(UNCATEGORIZED_ID)"
              class="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2.5 text-left text-xs transition"
              [class]="
                selectedCategory() === UNCATEGORIZED_ID
                  ? 'bg-amber-500 text-white shadow-xs'
                  : 'bg-amber-50/80 text-amber-900 hover:bg-amber-100/80 dark:bg-amber-950/40 dark:text-amber-200 dark:hover:bg-amber-950/70'
              "
            >
              <span class="flex min-w-0 items-center gap-2 font-semibold">
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full"
                  [class]="selectedCategory() === UNCATEGORIZED_ID ? 'bg-white' : 'bg-amber-500'"
                ></span>
                <span class="truncate">Sans catégorie</span>
              </span>
              <span class="flex shrink-0 items-center gap-1.5 tabular-nums">
                <span
                  class="rounded-full px-2 py-0.5 text-[11px] font-bold"
                  [class]="
                    selectedCategory() === UNCATEGORIZED_ID
                      ? 'bg-white/20 text-white'
                      : 'bg-amber-200/80 text-amber-900 dark:bg-amber-900/80 dark:text-amber-200'
                  "
                >
                  {{ uncategorizedStats().count }}
                </span>
              </span>
            </button>

            <button
              type="button"
              (click)="selectCategory('all')"
              class="flex w-full items-center justify-between gap-2 rounded-xl px-3 py-2 text-left text-xs transition"
              [class]="
                selectedCategory() === 'all'
                  ? 'bg-indigo-600 text-white shadow-xs'
                  : 'text-slate-700 hover:bg-slate-100 dark:text-slate-200 dark:hover:bg-slate-800'
              "
            >
              <span class="flex min-w-0 items-center gap-2 font-semibold">
                <span
                  class="h-2.5 w-2.5 shrink-0 rounded-full"
                  [class]="selectedCategory() === 'all' ? 'bg-white' : 'bg-slate-400'"
                ></span>
                <span class="truncate">Toutes les catégories</span>
              </span>
              <span
                class="shrink-0 text-[11px] font-semibold tabular-nums"
                [class]="
                  selectedCategory() === 'all'
                    ? 'text-indigo-100'
                    : 'text-slate-400 dark:text-slate-500'
                "
              >
                {{ attributeFilteredBase().length }}
              </span>
            </button>
          </div>

          <div
            class="my-3 flex items-center justify-between gap-2 border-t border-slate-100 pt-3 dark:border-slate-800"
          >
            <span class="text-[10px] font-bold uppercase tracking-wider text-slate-400">
              Arborescence ({{ state.rules().categories.length }})
            </span>
            <div class="flex items-center gap-2">
              <button
                type="button"
                (click)="openCreateCategoryModal()"
                class="rounded-lg bg-indigo-50 px-2 py-0.5 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300 dark:hover:bg-indigo-950"
                title="Créer une nouvelle catégorie"
              >
                + Nouvelle
              </button>
              <button
                type="button"
                (click)="toggleAllCategoriesExpanded()"
                class="text-[11px] font-medium text-indigo-600 hover:underline dark:text-indigo-400"
              >
                {{ areAllParentsExpanded() ? 'Replier' : 'Déplier' }}
              </button>
            </div>
          </div>

          <!-- Arbre récursif multi-niveaux des catégories -->
          <ng-template #categoryNodeTpl let-node="node">
            <div>
              <div class="group flex items-center gap-0.5">
                @if (node.children.length > 0) {
                  <button
                    type="button"
                    (click)="toggleParentExpanded(node.category.id)"
                    [attr.aria-label]="
                      isParentExpanded(node.category.id)
                        ? 'Replier ' + node.category.name
                        : 'Déplier ' + node.category.name
                    "
                    class="flex h-6 w-5 shrink-0 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
                  >
                    <svg
                      class="h-3.5 w-3.5 transition-transform"
                      [class.rotate-90]="isParentExpanded(node.category.id)"
                      fill="none"
                      viewBox="0 0 24 24"
                      stroke="currentColor"
                      stroke-width="2"
                    >
                      <path stroke-linecap="round" stroke-linejoin="round" d="M8.25 4.5l7.5 7.5-7.5 7.5" />
                    </svg>
                  </button>
                } @else {
                  <span class="w-5 shrink-0"></span>
                }

                <button
                  type="button"
                  (click)="selectCategory(node.category.id)"
                  class="flex min-w-0 flex-1 items-center justify-between gap-2 text-left text-xs transition"
                  [class]="
                    (node.depth === 0 ? 'rounded-xl px-2.5 py-2 ' : 'rounded-lg px-2 py-1.5 ') +
                    (selectedCategory() === node.category.id
                      ? 'bg-indigo-600 text-white shadow-xs'
                      : node.count === 0
                        ? 'text-slate-400 hover:bg-slate-100 dark:text-slate-500 dark:hover:bg-slate-800'
                        : node.depth === 0
                          ? 'text-slate-800 hover:bg-slate-100 dark:text-slate-100 dark:hover:bg-slate-800'
                          : 'text-slate-700 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800')
                  "
                >
                  <span class="flex min-w-0 items-center gap-2">
                    <span
                      class="shrink-0 rounded-full"
                      [class]="node.depth === 0 ? 'h-2.5 w-2.5' : 'h-2 w-2'"
                      [style.background-color]="
                        selectedCategory() === node.category.id ? '#ffffff' : node.category.color
                      "
                    ></span>
                    <span class="truncate" [class.font-semibold]="node.depth === 0">
                      {{ node.category.name }}
                    </span>
                  </span>

                  <span class="flex shrink-0 items-center gap-1.5 tabular-nums">
                    @if (node.count > 0) {
                      <span
                        class="text-[11px]"
                        [class]="
                          (node.depth === 0 ? 'font-medium ' : '') +
                          (selectedCategory() === node.category.id
                            ? 'text-indigo-100'
                            : node.depth === 0 && node.net >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-500 dark:text-slate-400')
                        "
                      >
                        {{ node.net | currency: 'EUR' : 'symbol' : '1.0-0' }}
                      </span>
                    }
                    <span
                      class="rounded-full px-1.5 py-0.5 text-[10px]"
                      [class]="
                        (node.depth === 0 ? 'font-bold ' : 'font-semibold ') +
                        (selectedCategory() === node.category.id
                          ? 'bg-white/20 text-white'
                          : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300')
                      "
                    >
                      {{ node.count }}
                    </span>
                  </span>
                </button>

                <button
                  type="button"
                  (click)="toggleCategoryMenu(node.category, $event)"
                  [attr.aria-label]="'Actions pour ' + node.category.name"
                  title="Modifier ou ajouter une sous-catégorie"
                  class="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg text-slate-400 transition hover:bg-slate-100 hover:text-slate-700 focus:opacity-100 dark:hover:bg-slate-800 dark:hover:text-slate-200 max-lg:opacity-70"
                  [class]="
                    openCategoryMenu()?.category?.id === node.category.id
                      ? 'bg-slate-100 text-slate-700 opacity-100 dark:bg-slate-800 dark:text-slate-200'
                      : 'opacity-0 group-hover:opacity-100'
                  "
                >
                  <svg class="h-3.5 w-3.5" fill="currentColor" viewBox="0 0 20 20">
                    <path
                      d="M3 10a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zM8.5 10a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0zM14 10a1.5 1.5 0 113 0 1.5 1.5 0 01-3 0z"
                    />
                  </svg>
                </button>
              </div>

              @if (node.children.length > 0 && isParentExpanded(node.category.id)) {
                <div class="ml-4 mt-0.5 space-y-0.5 border-l border-slate-200 pl-1.5 dark:border-slate-800">
                  @for (child of node.children; track child.category.id) {
                    <ng-container
                      [ngTemplateOutlet]="categoryNodeTpl"
                      [ngTemplateOutletContext]="{ node: child }"
                    />
                  }
                </div>
              }
            </div>
          </ng-template>

          <div class="max-h-[55vh] space-y-1 overflow-y-auto pr-0.5 lg:max-h-[calc(100vh-22rem)]">
            @for (node of filteredCategoryTree(); track node.category.id) {
              <ng-container
                [ngTemplateOutlet]="categoryNodeTpl"
                [ngTemplateOutletContext]="{ node: node }"
              />
            } @empty {
              <p class="py-4 text-center text-xs text-slate-400">Aucune catégorie trouvée.</p>
            }
          </div>
        </aside>

        <!-- PANNEAU DROIT : Transactions filtrées + recherche + sélection + création de règles -->
        <section class="min-w-0 space-y-4 lg:col-span-8 xl:col-span-9">
          <!-- En-tête de la catégorie sélectionnée -->
          <div
            class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex min-w-0 items-center gap-3">
                <span
                  class="h-4 w-4 shrink-0 rounded-full ring-4 ring-slate-100 dark:ring-slate-800"
                  [style.background-color]="selectedCategoryMeta().color"
                ></span>
                <div class="min-w-0">
                  <h2 class="truncate text-lg font-bold text-slate-900 dark:text-white">
                    {{ selectedCategoryMeta().label }}
                  </h2>
                  <p class="text-xs text-slate-500 dark:text-slate-400">
                    <strong>{{ filteredTransactions().length }}</strong> transaction(s)
                    @if (searchText().trim() && searchAllCategories() && selectedCategory() !== 'all') {
                      <span class="font-medium text-indigo-600 dark:text-indigo-400">
                        · Recherche étendue à toutes les catégories
                      </span>
                    } @else if (searchText().trim()) {
                      <span> · filtrées par « {{ searchText().trim() }} »</span>
                    }
                    @if (ignoredFilter() === 'only') {
                      <span class="font-medium text-indigo-600 dark:text-indigo-400">
                        · Transferts ignorés uniquement
                      </span>
                    } @else if (ignoredFilter() === 'include' && state.ignoredCount() > 0) {
                      <span> · transferts ignorés inclus</span>
                    }
                    @if (dateFrom() || dateTo()) {
                      <span>
                        · Période {{ dateFrom() ? formatDate(dateFrom()!) : '…' }} →
                        {{ dateTo() ? formatDate(dateTo()!) : '…' }}
                      </span>
                    }
                  </p>
                </div>
              </div>

              <div class="flex flex-wrap gap-2 text-xs font-semibold tabular-nums">
                <span
                  class="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300"
                >
                  +{{ filteredSummary().inflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </span>
                <span
                  class="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300"
                >
                  -{{ filteredSummary().outflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </span>
                <span
                  class="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800 dark:bg-slate-800 dark:text-slate-200"
                >
                  Net : {{ filteredSummary().net | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </span>
              </div>
            </div>

            <!-- Barre de recherche texte & contrôles -->
            <div class="mt-4 flex flex-col gap-2.5 sm:flex-row sm:items-center">
              <div class="relative flex-1">
                <svg
                  class="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
                  fill="none"
                  viewBox="0 0 24 24"
                  stroke="currentColor"
                  stroke-width="2"
                >
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M21 21l-5.197-5.197m0 0A7.5 7.5 0 105.196 5.196a7.5 7.5 0 0010.607 10.607z"
                  />
                </svg>
                <input
                  type="search"
                  [ngModel]="searchText()"
                  (ngModelChange)="onSearchChange($event)"
                  placeholder="Rechercher : commerçant, libellé, IBAN, tag, séquence…"
                  aria-label="Rechercher dans les transactions"
                  class="w-full rounded-xl border border-slate-300 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <!-- Bouton d'affichage des filtres avancés -->
              <button
                type="button"
                (click)="filtersExpanded.set(!filtersExpanded())"
                [attr.aria-expanded]="filtersExpanded()"
                class="inline-flex shrink-0 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition"
                [class]="
                  filtersExpanded() || hasActiveAdvancedFilters()
                    ? 'border-indigo-300 bg-indigo-50 text-indigo-700 dark:border-indigo-700 dark:bg-indigo-950/60 dark:text-indigo-300'
                    : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                "
              >
                <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path
                    stroke-linecap="round"
                    stroke-linejoin="round"
                    d="M12 3c2.755 0 5.455.232 8.083.678.533.09.917.556.917 1.096v1.044a2.25 2.25 0 01-.659 1.591l-5.432 5.432a2.25 2.25 0 00-.659 1.591v2.927a2.25 2.25 0 01-1.244 2.013L9.75 21v-6.568a2.25 2.25 0 00-.659-1.591L3.659 7.409A2.25 2.25 0 013 5.818V4.774c0-.54.384-1.006.917-1.096A48.32 48.32 0 0112 3z"
                  />
                </svg>
                <span>Filtres</span>
                @if (activeAdvancedFilterCount() > 0) {
                  <span
                    class="rounded-full bg-indigo-600 px-1.5 py-0.5 text-[10px] font-bold leading-none text-white"
                  >
                    {{ activeAdvancedFilterCount() }}
                  </span>
                }
              </button>

              <!-- Bascule Liste / Groupé (IBAN & motifs) -->
              <div
                class="inline-flex shrink-0 rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
              >
                <button
                  type="button"
                  (click)="viewMode.set('list')"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                  [class]="
                    viewMode() === 'list'
                      ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  "
                >
                  Liste
                </button>
                <button
                  type="button"
                  (click)="viewMode.set('grouped')"
                  class="rounded-lg px-3 py-1.5 text-xs font-semibold transition"
                  [class]="
                    viewMode() === 'grouped'
                      ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                      : 'text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
                  "
                >
                  Groupé ({{ groupedTransactions().length }})
                </button>
              </div>

              @if (viewMode() === 'list') {
                <select
                  [ngModel]="sortMode()"
                  (ngModelChange)="sortMode.set($event)"
                  aria-label="Ordre de tri"
                  class="shrink-0 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-medium text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                >
                  <option value="date_desc">Plus récentes</option>
                  <option value="amount_desc">Montants élevés</option>
                  <option value="name_asc">Contrepartie A–Z</option>
                </select>
              }
            </div>

            <!-- Option d'extension de la recherche à toutes les catégories -->
            @if (searchText().trim() && selectedCategory() !== 'all') {
              <div class="mt-2.5 flex flex-wrap items-center justify-between gap-2 text-xs">
                <label class="inline-flex cursor-pointer items-center gap-2 text-slate-600 dark:text-slate-300">
                  <input
                    type="checkbox"
                    [ngModel]="searchAllCategories()"
                    (ngModelChange)="searchAllCategories.set($event); pageSize.set(50)"
                    class="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                  />
                  Chercher dans toutes les catégories
                  @if (!searchAllCategories() && globalSearchMatchCount() > filteredTransactions().length) {
                    <span class="font-semibold text-indigo-600 dark:text-indigo-400">
                      ({{ globalSearchMatchCount() }} résultat(s) au total)
                    </span>
                  }
                </label>

                <button
                  type="button"
                  (click)="clearSearch()"
                  class="font-medium text-slate-500 hover:text-indigo-600 hover:underline dark:text-slate-400"
                >
                  Effacer la recherche
                </button>
              </div>
            }

            <!-- Badges récapitulatifs des filtres avancés actifs (visibles même panneau replié) -->
            @if (hasActiveAdvancedFilters() && !filtersExpanded()) {
              <div class="mt-3 flex flex-wrap items-center gap-1.5 text-[11px]">
                @if (selectedAccountIban() !== 'all') {
                  <button
                    type="button"
                    (click)="onAccountFilterChange('all')"
                    title="Retirer le filtre de compte"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Compte : {{ selectedAccountLabel() }}
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (selectedFileTag() !== 'all') {
                  <button
                    type="button"
                    (click)="onFileTagFilterChange('all')"
                    title="Retirer le filtre de tag"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Tag : {{ selectedFileTagLabel() }}
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (minAmount() !== null && minAmount() !== '') {
                  <button
                    type="button"
                    (click)="onMinAmountChange(null)"
                    title="Retirer le montant minimum"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Min : {{ minAmount() }} €
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (maxAmount() !== null && maxAmount() !== '') {
                  <button
                    type="button"
                    (click)="onMaxAmountChange(null)"
                    title="Retirer le montant maximum"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Max : {{ maxAmount() }} €
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (dateFrom()) {
                  <button
                    type="button"
                    (click)="onDateFromChange(null)"
                    title="Retirer la date de début"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Du : {{ formatDate(dateFrom()!) }}
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (dateTo()) {
                  <button
                    type="button"
                    (click)="onDateToChange(null)"
                    title="Retirer la date de fin"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    Au : {{ formatDate(dateTo()!) }}
                    <span aria-hidden="true">×</span>
                  </button>
                }
                @if (ignoredFilter() !== 'exclude') {
                  <button
                    type="button"
                    (click)="onIgnoredFilterChange('exclude')"
                    title="Masquer à nouveau les transferts ignorés"
                    class="inline-flex items-center gap-1 rounded-full bg-indigo-50 px-2.5 py-0.5 font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300"
                  >
                    {{ ignoredFilter() === 'only' ? 'Transferts ignorés uniquement' : 'Transferts ignorés inclus' }}
                    <span aria-hidden="true">×</span>
                  </button>
                }
                <button
                  type="button"
                  (click)="resetAdvancedFilters()"
                  class="ml-1 font-semibold text-slate-500 hover:text-indigo-600 hover:underline dark:text-slate-400 dark:hover:text-indigo-400"
                >
                  Réinitialiser
                </button>
              </div>
            }

            <!-- Panneau dépliable des filtres avancés (comptes, tags, montants, dates, transferts ignorés) -->
            @if (filtersExpanded()) {
              <div class="mt-3.5 space-y-3 border-t border-slate-100 pt-3.5 dark:border-slate-800">
                <!-- Pastilles par compte bancaire (vérification fusion multi-CSV) -->
                @if (accountSummaryPills().length > 0) {
                  <div class="flex flex-wrap items-center gap-1.5 text-xs">
                    <button
                      type="button"
                      (click)="onAccountFilterChange('all')"
                      class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition"
                      [class]="
                        selectedAccountIban() === 'all'
                          ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                          : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300'
                      "
                    >
                      Tous les comptes ({{ baseTransactions().length }})
                    </button>

                    @for (acc of accountSummaryPills(); track acc.key) {
                      <button
                        type="button"
                        (click)="toggleAccountFilter(acc.key)"
                        class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition"
                        [style.background-color]="
                          selectedAccountIban() === acc.key ? acc.color : acc.color + '1a'
                        "
                        [style.color]="selectedAccountIban() === acc.key ? '#ffffff' : acc.color"
                      >
                        <span
                          class="h-2 w-2 rounded-full"
                          [style.background-color]="selectedAccountIban() === acc.key ? '#ffffff' : acc.color"
                        ></span>
                        <span>{{ acc.label }}</span>
                        <span class="opacity-80">({{ acc.count }})</span>
                      </button>
                    }
                  </div>
                }

                <!-- Grille des filtres numériques, tags, dates et transferts ignorés -->
                <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-2 xl:grid-cols-6">
                  @if (state.fileTags().length > 0) {
                    <div>
                      <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Tag fichier / compte
                      </label>
                      <select
                        [ngModel]="selectedFileTag()"
                        (ngModelChange)="onFileTagFilterChange($event)"
                        aria-label="Filtrer par tag fichier ou compte"
                        class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="all">Tous les tags</option>
                        <option value="untagged">Sans tag</option>
                        @for (tag of state.fileTags(); track tag.id) {
                          <option [value]="tag.id">{{ tag.name }}</option>
                        }
                      </select>
                    </div>
                  }

                  <div>
                    <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Montant min (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      [ngModel]="minAmount()"
                      (ngModelChange)="onMinAmountChange($event)"
                      placeholder="Ex : -500"
                      aria-label="Montant minimum en euros"
                      class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div>
                    <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Montant max (€)
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      [ngModel]="maxAmount()"
                      (ngModelChange)="onMaxAmountChange($event)"
                      placeholder="Ex : 0"
                      aria-label="Montant maximum en euros"
                      class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div>
                    <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Date début
                    </label>
                    <input
                      type="date"
                      [ngModel]="dateFrom() ?? ''"
                      (ngModelChange)="onDateFromChange($event)"
                      aria-label="Date de début"
                      class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  <div>
                    <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                      Date fin
                    </label>
                    <input
                      type="date"
                      [ngModel]="dateTo() ?? ''"
                      (ngModelChange)="onDateToChange($event)"
                      aria-label="Date de fin"
                      class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  </div>

                  @if (state.ignoredCount() > 0 || ignoredFilter() !== 'exclude') {
                    <div>
                      <label class="mb-1 block text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Transferts ignorés
                      </label>
                      <select
                        [ngModel]="ignoredFilter()"
                        (ngModelChange)="onIgnoredFilterChange($event)"
                        aria-label="Filtre transferts ignorés"
                        class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                      >
                        <option value="exclude">Masquer ({{ state.ignoredCount() }})</option>
                        <option value="include">Tout afficher</option>
                        <option value="only">Ignorés uniquement ({{ state.ignoredCount() }})</option>
                      </select>
                    </div>
                  }
                </div>

                @if (hasActiveAdvancedFilters() || searchText().trim()) {
                  <div class="flex justify-end">
                    <button
                      type="button"
                      (click)="resetAllFilters()"
                      class="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Réinitialiser les filtres
                    </button>
                  </div>
                }
              </div>
            }
          </div>

          <!-- Barre de sélection globale (Tout sélectionner + compteur) -->
          @if (filteredTransactions().length > 0) {
            <div
              class="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-slate-200 bg-white px-4 py-2.5 text-xs shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <label class="inline-flex cursor-pointer items-center gap-2.5 font-semibold text-slate-700 dark:text-slate-200">
                <input
                  type="checkbox"
                  [checked]="allFilteredSelected()"
                  [indeterminate]="someFilteredSelected() && !allFilteredSelected()"
                  (change)="toggleSelectAllFiltered()"
                  class="h-4 w-4 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                />
                <span>
                  {{
                    allFilteredSelected()
                      ? 'Tout désélectionner'
                      : 'Tout sélectionner (' + filteredTransactions().length + ')'
                  }}
                </span>
              </label>

              <div class="flex flex-wrap items-center gap-2">
                @if (selectedIds().size > 0) {
                  <span
                    class="rounded-full bg-indigo-100 px-2.5 py-0.5 font-bold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  >
                    {{ selectedIds().size }} sélectionnée(s)
                  </span>
                  <button
                    type="button"
                    (click)="openIbanGroupModal()"
                    [disabled]="selectionSummary().ibanCount === 0 || state.isSaving()"
                    [title]="
                      selectionSummary().ibanCount === 0
                        ? 'Sélectionnez au moins une transaction avec un IBAN'
                        : 'Regrouper les IBAN sélectionnés sous un même commerçant'
                    "
                    class="rounded-lg border border-teal-200 bg-teal-50 px-3 py-1 font-semibold text-teal-800 transition hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300 dark:hover:bg-teal-950"
                  >
                    Grouper IBAN ({{ selectionSummary().ibanCount }})
                  </button>
                  <button
                    type="button"
                    (click)="openRuleModal()"
                    class="rounded-lg bg-indigo-600 px-3 py-1 font-semibold text-white transition hover:bg-indigo-500"
                  >
                    Créer des règles ({{ selectionSummary().estimatedRuleCount }})
                  </button>
                  <button
                    type="button"
                    (click)="clearSelection()"
                    class="font-medium text-slate-500 hover:text-slate-800 hover:underline dark:text-slate-400 dark:hover:text-slate-200"
                  >
                    Effacer
                  </button>
                } @else {
                  <span class="text-slate-400 dark:text-slate-500">
                    Cochez des opérations (Shift+clic supporté) pour créer un lot de règles
                  </span>
                }
              </div>
            </div>
          }

          <!-- ÉTAT VIDE -->
          @if (filteredTransactions().length === 0) {
            <div
              class="rounded-2xl border border-slate-200 bg-white p-10 text-center dark:border-slate-800 dark:bg-slate-900"
            >
              @if (selectedCategory() === UNCATEGORIZED_ID && !searchText().trim() && !hasActiveAdvancedFilters()) {
                <div
                  class="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400"
                >
                  <svg class="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                  </svg>
                </div>
                <h3 class="mt-3 text-lg font-bold text-slate-900 dark:text-white">
                  Toutes vos transactions sont catégorisées !
                </h3>
                <p class="mx-auto mt-1 max-w-md text-xs text-slate-500 dark:text-slate-400">
                  Sélectionnez une catégorie dans la colonne de gauche pour consulter vos dépenses ou
                  importez un nouvel extrait CSV.
                </p>
                <div class="mt-5 flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    (click)="selectCategory('all')"
                    class="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                  >
                    Voir toutes les transactions
                  </button>
                  <a
                    routerLink="/import"
                    class="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    Importer un CSV
                  </a>
                </div>
              } @else {
                <p class="text-sm font-medium text-slate-600 dark:text-slate-300">
                  Aucune transaction ne correspond à ce filtre.
                </p>
                <div class="mt-3 flex flex-wrap justify-center gap-2">
                  @if (searchText().trim() && !searchAllCategories() && globalSearchMatchCount() > 0) {
                    <button
                      type="button"
                      (click)="searchAllCategories.set(true)"
                      class="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      Afficher les {{ globalSearchMatchCount() }} résultat(s) dans toutes les catégories
                    </button>
                  }
                  @if (hasActiveAdvancedFilters() || searchText().trim()) {
                    <button
                      type="button"
                      (click)="resetAllFilters()"
                      class="rounded-xl border border-slate-200 px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                    >
                      Réinitialiser les filtres
                    </button>
                  }
                </div>
              }
            </div>
          } @else if (viewMode() === 'list') {
            <!-- VUE LISTE : Transactions individuelles cochables -->
            <div
              class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
            >
              <div class="divide-y divide-slate-100 dark:divide-slate-800">
                @for (tx of visibleTransactions(); track tx.id; let idx = $index) {
                  @let preview = getPreviewInfo(tx);
                  @let isSelected = isTxSelected(tx.id);
                  <div
                    class="flex items-start gap-3 p-3.5 transition"
                    [class]="
                      isSelected
                        ? 'bg-indigo-50/70 dark:bg-indigo-950/30'
                        : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                    "
                    [class.opacity-60]="tx.ignoredTransfer"
                  >
                    <!-- Checkbox -->
                    <div class="pt-0.5">
                      <input
                        type="checkbox"
                        [checked]="isSelected"
                        (click)="onRowCheckboxClick(tx.id, idx, $event)"
                        [attr.aria-label]="'Sélectionner ' + (tx.merchantName || tx.counterpartyName)"
                        class="h-4 w-4 cursor-pointer rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </div>

                    <!-- Contenu de la ligne -->
                    <div class="flex min-w-0 flex-1 flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0 flex-1 space-y-1">
                        <div class="flex flex-wrap items-center gap-2">
                          <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
                            {{ formatDate(tx.date) }}
                          </span>
                          <span class="truncate text-sm font-semibold text-slate-900 dark:text-white">
                            {{ tx.merchantName || tx.counterpartyName || 'Opération sans nom' }}
                          </span>
                          @if (tx.counterpartyIban) {
                            <button
                              type="button"
                              (click)="searchByIban(tx.counterpartyIban)"
                              title="Filtrer les opérations de cet IBAN"
                              class="rounded bg-sky-50 px-1.5 py-0.5 font-mono text-[10px] font-medium text-sky-700 transition hover:bg-sky-100 dark:bg-sky-950/70 dark:text-sky-300 dark:hover:bg-sky-900/70"
                            >
                              {{ formatIbanShort(tx.counterpartyIban) }}
                            </button>
                            @if (state.getIbanGroupForIban(tx.counterpartyIban); as ibanGroup) {
                              <button
                                type="button"
                                (click)="searchByIbanGroup(ibanGroup)"
                                [title]="'Groupe IBAN (' + ibanGroup.ibans.length + ' IBAN) — cliquer pour filtrer'"
                                class="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-teal-200/80 transition hover:bg-teal-100 dark:bg-teal-950/70 dark:text-teal-300 dark:ring-teal-800/80 dark:hover:bg-teal-900/70"
                              >
                                <svg class="h-2.5 w-2.5 shrink-0" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                                  <path stroke-linecap="round" stroke-linejoin="round" d="M13.19 8.688a4.5 4.5 0 011.242 7.244l-4.5 4.5a4.5 4.5 0 01-6.364-6.364l1.757-1.757m13.35-.622l1.757-1.757a4.5 4.5 0 00-6.364-6.364l-4.5 4.5a4.5 4.5 0 001.242 7.244" />
                                </svg>
                                {{ ibanGroup.name }}
                              </button>
                            }
                          }
                          @if (state.getTransactionFileTag(tx); as fileTag) {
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
                          @if (tx.ignoredTransfer) {
                            <span
                              class="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                            >
                              Transfert ignoré
                            </span>
                          }
                          @if (tx.manualOverride) {
                            <span
                              class="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                            >
                              Manuel
                            </span>
                          }
                        </div>

                        <!-- Aperçu nettoyé : communication, canal, reste -->
                        <div
                          class="flex flex-wrap items-baseline gap-x-2 gap-y-0.5 text-xs text-slate-500 dark:text-slate-400"
                          [title]="tx.details"
                        >
                          @if (preview.communication) {
                            <span class="font-medium text-slate-700 dark:text-slate-200">
                              {{ preview.communication }}
                            </span>
                          }
                          @if (preview.channel) {
                            <span
                              class="rounded bg-slate-100 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                            >
                              {{ preview.channel }}
                            </span>
                          }
                          @if (preview.extra) {
                            <span class="truncate">{{ preview.extra }}</span>
                          }
                          @if (!preview.communication && !preview.channel && !preview.extra && tx.details) {
                            <span class="line-clamp-1">{{ tx.details }}</span>
                          }
                        </div>
                      </div>

                      <!-- Catégorie inline + Action règle rapide + Montant -->
                      <div class="flex flex-wrap items-center justify-between gap-2 sm:justify-end">
                        <div class="flex items-center gap-1.5">
                          <select
                            [ngModel]="tx.categoryId || UNCATEGORIZED_ID"
                            (ngModelChange)="onInlineCategoryOverride(tx, $event)"
                            [disabled]="state.isSaving()"
                            aria-label="Catégorie de la transaction"
                            class="max-w-[190px] rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 text-[11px] font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                            [style.border-left-width.px]="4"
                            [style.border-left-color]="categoryColor(tx.categoryId)"
                          >
                            <option [value]="UNCATEGORIZED_ID">Sans catégorie</option>
                            @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                              <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                            }
                          </select>

                          <button
                            type="button"
                            (click)="openTransactionDetail(tx)"
                            title="Voir tous les détails de la transaction"
                            [attr.aria-label]="'Voir les détails de ' + (tx.merchantName || tx.counterpartyName)"
                            class="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-100 hover:text-slate-900 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800 dark:hover:text-white"
                          >
                            <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.9">
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z"
                              />
                              <path
                                stroke-linecap="round"
                                stroke-linejoin="round"
                                d="M15 12a3 3 0 11-6 0 3 3 0 016 0z"
                              />
                            </svg>
                            <span class="hidden sm:inline">Détails</span>
                          </button>

                          <button
                            type="button"
                            (click)="openRuleModalForTransactions([tx])"
                            title="Créer une règle à partir de cette opération"
                            class="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-semibold text-indigo-600 transition hover:border-indigo-300 hover:bg-indigo-50 dark:border-slate-700 dark:text-indigo-400 dark:hover:bg-indigo-950/60"
                          >
                            + Règle
                          </button>
                        </div>

                        <p
                          class="min-w-[88px] text-right text-sm font-bold tabular-nums"
                          [class]="
                            tx.amount >= 0
                              ? 'text-emerald-600 dark:text-emerald-400'
                              : 'text-slate-900 dark:text-white'
                          "
                        >
                          {{ tx.amount | currency: tx.currency : 'symbol' : '1.2-2' }}
                        </p>
                      </div>
                    </div>
                  </div>
                }
              </div>

              @if (filteredTransactions().length > pageSize()) {
                <div
                  class="flex flex-wrap items-center justify-center gap-3 border-t border-slate-100 bg-slate-50 p-3 dark:border-slate-800 dark:bg-slate-800/50"
                >
                  <button
                    type="button"
                    (click)="showMore()"
                    class="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-indigo-600 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-indigo-400 dark:ring-slate-700"
                  >
                    Afficher plus ({{ filteredTransactions().length - pageSize() }} restantes)
                  </button>
                  <button
                    type="button"
                    (click)="showAll()"
                    class="text-xs font-medium text-slate-500 hover:text-indigo-600 hover:underline dark:text-slate-400"
                  >
                    Tout afficher
                  </button>
                </div>
              }
            </div>
          } @else {
            <!-- VUE GROUPÉE (Pareto par IBAN / Motif) avec cases à cocher -->
            <div class="space-y-3">
              @for (group of groupedTransactions(); track group.key; let idx = $index) {
                @let groupChecked = isGroupFullySelected(group);
                @let groupPartial = isGroupPartiallySelected(group);
                <article
                  class="rounded-2xl border bg-white p-4 shadow-xs transition dark:bg-slate-900"
                  [class]="
                    groupChecked
                      ? 'border-indigo-400 ring-1 ring-indigo-400/40 dark:border-indigo-500'
                      : 'border-slate-200 hover:border-indigo-300 dark:border-slate-800 dark:hover:border-indigo-800'
                  "
                >
                  <div class="flex items-start gap-3">
                    <!-- Checkbox du groupe -->
                    <div class="pt-1">
                      <input
                        type="checkbox"
                        [checked]="groupChecked"
                        [indeterminate]="groupPartial"
                        (change)="toggleGroupSelection(group)"
                        [attr.aria-label]="'Sélectionner le groupe ' + group.displayLabel"
                        class="h-4 w-4 cursor-pointer rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                      />
                    </div>

                    <div class="min-w-0 flex-1">
                      <div class="flex flex-col gap-2 sm:flex-row sm:items-start sm:justify-between">
                        <div class="min-w-0 space-y-1">
                          <div class="flex flex-wrap items-center gap-2">
                            <span
                              class="inline-flex h-5 min-w-5 items-center justify-center rounded bg-slate-100 px-1.5 text-[11px] font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                            >
                              #{{ idx + 1 }}
                            </span>
                            <span
                              class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                              [class]="
                                group.groupType === 'iban_group'
                                  ? 'bg-teal-100 text-teal-800 dark:bg-teal-950 dark:text-teal-300'
                                  : group.groupType === 'iban'
                                    ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                                    : 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                              "
                            >
                              @if (group.groupType === 'iban_group') {
                                Groupe · {{ group.ibans?.length || 1 }} IBAN
                              } @else if (group.groupType === 'iban') {
                                IBAN
                              } @else {
                                Motif / Carte
                              }
                            </span>
                            <h3 class="truncate text-sm font-bold text-slate-900 dark:text-white">
                              {{ group.displayLabel }}
                            </h3>
                            @if (group.iban) {
                              <code
                                class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                              >
                                {{ group.iban }}
                              </code>
                            } @else if (group.ibans && group.ibans.length > 0) {
                              @for (gIban of group.ibans.slice(0, 3); track gIban) {
                                <code
                                  class="rounded bg-teal-50/80 px-1.5 py-0.5 font-mono text-[10px] text-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
                                >
                                  {{ formatIbanShort(gIban) }}
                                </code>
                              }
                              @if (group.ibans.length > 3) {
                                <span class="text-[10px] font-semibold text-teal-700 dark:text-teal-400">
                                  +{{ group.ibans.length - 3 }}
                                </span>
                              }
                            }
                            @for (fileTag of getGroupFileTags(group); track fileTag.id) {
                              <span
                                class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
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

                          <p class="text-xs text-slate-500 dark:text-slate-400">
                            <strong>{{ group.count }}</strong> transaction(s) · du
                            {{ formatDate(group.dateRange.min) }} au {{ formatDate(group.dateRange.max) }} ·
                            <span class="text-indigo-600 dark:text-indigo-400">
                              {{ group.sharePct | number: '1.1-1' }} % du volume
                            </span>
                          </p>
                        </div>

                        <div class="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                          <p
                            class="text-base font-bold tabular-nums"
                            [class]="
                              group.totalSignedAmount >= 0
                                ? 'text-emerald-600 dark:text-emerald-400'
                                : 'text-rose-600 dark:text-rose-400'
                            "
                          >
                            {{ group.totalSignedAmount | currency: 'EUR' : 'symbol' : '1.2-2' }}
                          </p>

                          <div class="flex flex-wrap items-center gap-1.5">
                            <button
                              type="button"
                              (click)="openRuleModalForTransactions(group.transactions)"
                              class="rounded-lg bg-indigo-50 px-2.5 py-1 text-[11px] font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:bg-indigo-950/70 dark:text-indigo-300 dark:hover:bg-indigo-950"
                            >
                              Créer règle
                            </button>
                            @if (group.groupType === 'iban') {
                              <button
                                type="button"
                                (click)="openIbanGroupModalForTransactions(group.transactions)"
                                [disabled]="state.isSaving()"
                                class="rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 transition hover:bg-teal-100 disabled:opacity-50 dark:bg-teal-950/70 dark:text-teal-300 dark:hover:bg-teal-950"
                              >
                                Grouper IBAN
                              </button>
                            } @else if (group.groupType === 'iban_group') {
                              <a
                                routerLink="/rules"
                                [queryParams]="{ tab: 'groups' }"
                                class="rounded-lg bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-700 transition hover:bg-teal-100 dark:bg-teal-950/70 dark:text-teal-300 dark:hover:bg-teal-950"
                              >
                                Gérer groupe
                              </a>
                            }
                            @if (group.iban) {
                              <button
                                type="button"
                                (click)="ignoreGroupTransfer(group)"
                                [disabled]="state.isSaving()"
                                class="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                              >
                                Ignorer transfert
                              </button>
                            }
                            <button
                              type="button"
                              (click)="toggleExpandedGroup(group.key)"
                              class="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                            >
                              {{ isGroupExpanded(group.key) ? 'Masquer' : 'Opérations (' + group.count + ')' }}
                            </button>
                          </div>
                        </div>
                      </div>

                      <!-- Détail dépliable des transactions du groupe -->
                      @if (isGroupExpanded(group.key)) {
                        <div class="mt-3 rounded-xl bg-slate-50 p-2.5 dark:bg-slate-800/60">
                          <ul class="divide-y divide-slate-200/70 dark:divide-slate-700/60">
                            @for (tx of getSortedGroupTransactions(group); track tx.id) {
                              @let info = getPreviewInfo(tx, group.displayLabel);
                              <li
                                class="flex items-center gap-2.5 py-1.5 text-xs"
                                [class.opacity-60]="tx.ignoredTransfer"
                              >
                                <input
                                  type="checkbox"
                                  [checked]="isTxSelected(tx.id)"
                                  (change)="toggleSingleTx(tx.id)"
                                  class="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
                                />
                                <span
                                  class="min-w-[78px] text-right font-bold tabular-nums"
                                  [class]="
                                    tx.amount >= 0
                                      ? 'text-emerald-600 dark:text-emerald-400'
                                      : 'text-slate-900 dark:text-white'
                                  "
                                >
                                  {{ tx.amount | currency: tx.currency : 'symbol' : '1.2-2' }}
                                </span>
                                <span class="shrink-0 font-mono text-[11px] text-slate-500 dark:text-slate-400">
                                  {{ formatDate(tx.date) }}
                                </span>
                                <span class="min-w-0 flex-1 truncate text-slate-700 dark:text-slate-200">
                                  {{ info.communication || info.extra || tx.counterpartyName || tx.details }}
                                </span>
                                @if (tx.ignoredTransfer) {
                                  <span
                                    class="shrink-0 rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                                  >
                                    Ignoré
                                  </span>
                                }
                                <button
                                  type="button"
                                  (click)="openTransactionDetail(tx)"
                                  title="Voir tous les détails de la transaction"
                                  class="shrink-0 rounded-md border border-slate-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-slate-600 transition hover:border-slate-300 hover:text-indigo-600 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:text-indigo-400"
                                >
                                  Détails
                                </button>
                              </li>
                            }
                          </ul>
                        </div>
                      }
                    </div>
                  </div>
                </article>
              }
            </div>
          }
        </section>
      </div>

      <!-- BARRE D'ACTIONS FLOTTANTE EN BAS quand des transactions sont cochées -->
      @if (selectedIds().size > 0) {
        <div
          class="fixed inset-x-3 bottom-20 z-30 mx-auto max-w-4xl rounded-2xl border border-indigo-200 bg-white/95 p-3.5 shadow-xl backdrop-blur-md dark:border-indigo-800 dark:bg-slate-900/95 lg:bottom-5 lg:left-68 lg:right-6"
        >
          <div class="flex flex-col gap-3 md:flex-row md:items-center md:justify-between">
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span
                  class="rounded-full bg-indigo-600 px-2.5 py-0.5 text-xs font-bold text-white tabular-nums"
                >
                  {{ selectedTransactions().length }} sélectionnée(s)
                </span>
                <span class="text-xs font-semibold text-slate-700 tabular-nums dark:text-slate-200">
                  {{ selectionSummary().totalSigned | currency: 'EUR' : 'symbol' : '1.2-2' }}
                </span>
              </div>
              <p class="mt-0.5 text-[11px] text-slate-500 dark:text-slate-400">
                {{ selectionSummary().ibanCount }} IBAN distinct(s) ·
                {{ selectionSummary().noIbanCount }} opération(s) sans IBAN
                @if (selectionSummary().estimatedRuleCount > 0) {
                  <span> → {{ selectionSummary().estimatedRuleCount }} règle(s) proposée(s)</span>
                }
              </p>
            </div>

            <div class="flex flex-wrap items-center gap-2">
              <!-- Forçage manuel rapide (sans créer de règle) -->
              <div class="flex items-center gap-1.5">
                <select
                  [(ngModel)]="quickManualCategoryId"
                  aria-label="Forcer une catégorie sans créer de règle"
                  class="max-w-[175px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-2 text-xs text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                >
                  <option value="">Catégoriser sans règle…</option>
                  @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                    <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                  }
                </select>
                @if (quickManualCategoryId) {
                  <button
                    type="button"
                    (click)="applyQuickManualBatch()"
                    [disabled]="state.isSaving()"
                    class="rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-600 dark:bg-slate-800 dark:text-slate-200"
                  >
                    Appliquer
                  </button>
                }
              </div>

              <!-- Action : Grouper les IBAN sélectionnés -->
              <button
                type="button"
                (click)="openIbanGroupModal()"
                [disabled]="selectionSummary().ibanCount === 0 || state.isSaving()"
                [title]="
                  selectionSummary().ibanCount === 0
                    ? 'Sélectionnez au moins une transaction avec un IBAN'
                    : 'Regrouper les IBAN sélectionnés sous un même commerçant'
                "
                class="rounded-xl border border-teal-200 bg-teal-50 px-3.5 py-2 text-xs font-semibold text-teal-800 shadow-xs transition hover:bg-teal-100 disabled:cursor-not-allowed disabled:opacity-45 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300 dark:hover:bg-teal-950"
              >
                Grouper IBAN ({{ selectionSummary().ibanCount }})
              </button>

              <!-- CTA principal : Créer un jeu de règles -->
              <button
                type="button"
                (click)="openRuleModal()"
                [disabled]="state.isSaving()"
                class="rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500 disabled:opacity-50"
              >
                Créer un jeu de règles ({{ selectionSummary().estimatedRuleCount }})
              </button>

              <button
                type="button"
                (click)="clearSelection()"
                class="rounded-xl px-2.5 py-2 text-xs font-medium text-slate-500 hover:bg-slate-100 hover:text-slate-800 dark:text-slate-400 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                Annuler
              </button>
            </div>
          </div>
        </div>
      }

      <!-- MODALE : CRÉATION D'UN JEU DE RÈGLES (IBAN multiples + mots-clés) -->
      @if (isRuleModalOpen()) {
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          (click)="closeRuleModal()"
        >
          <div
            class="flex max-h-[90vh] w-full max-w-3xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
            (click)="$event.stopPropagation()"
          >
            <!-- En-tête modale -->
            <div
              class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4 dark:border-slate-800"
            >
              <div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">
                  Créer un jeu de règles
                </h2>
                <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Basé sur <strong>{{ modalSourceTransactions().length }}</strong> transaction(s) —
                  toutes les règles créées seront synchronisées sur Google Drive et appliquées immédiatement.
                </p>
              </div>
              <button
                type="button"
                (click)="closeRuleModal()"
                aria-label="Fermer"
                class="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <!-- Corps scrollable -->
            <div class="flex-1 space-y-5 overflow-y-auto px-6 py-5">
              <!-- Étape 1 : Action cible (Catégoriser ou Ajouter à la liste d'exclusion) -->
              <div class="space-y-3">
                <div class="flex flex-wrap items-center justify-between gap-2">
                  <label class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    1. Action pour toutes ces règles
                  </label>
                  <div
                    class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <button
                      type="button"
                      (click)="ruleTargetAction.set('categorize')"
                      class="rounded-lg px-3 py-1 text-xs font-semibold transition"
                      [class]="
                        ruleTargetAction() === 'categorize'
                          ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      "
                    >
                      Catégoriser
                    </button>
                    <button
                      type="button"
                      (click)="ruleTargetAction.set('ignore')"
                      class="rounded-lg px-3 py-1 text-xs font-semibold transition"
                      [class]="
                        ruleTargetAction() === 'ignore'
                          ? 'bg-amber-500 text-white shadow-xs'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      "
                    >
                      Ajouter à la liste d’exclusion
                    </button>
                  </div>
                </div>

                @if (ruleTargetAction() === 'categorize') {
                  <select
                    [(ngModel)]="modalCategoryId"
                    aria-label="Catégorie cible"
                    class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm font-medium text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="" disabled>Choisir une catégorie…</option>
                    @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                      <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                    }
                  </select>
                } @else {
                  <div
                    class="rounded-xl border border-amber-200 bg-amber-50/80 px-3.5 py-2.5 text-xs text-amber-900 dark:border-amber-900/70 dark:bg-amber-950/40 dark:text-amber-200"
                  >
                    Les opérations correspondantes (présentes et futures) seront ajoutées à la
                    <strong>liste d’exclusion</strong> : masquées du tableau de bord et par défaut
                    dans l’écran Transactions, et gérables dans
                    <strong>Paramètres → Transferts ignorés</strong>.
                  </div>
                }
              </div>

              <!-- Étape 2 : Choix du mode (Multi-règles IBAN/motifs vs 1 seule règle mot-clé) -->
              <div>
                <div class="mb-3 flex flex-wrap items-center justify-between gap-2">
                  <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                    2. Règles à enregistrer
                  </span>
                  <div
                    class="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 dark:border-slate-700 dark:bg-slate-800"
                  >
                    <button
                      type="button"
                      (click)="ruleBuilderMode.set('batch')"
                      class="rounded-lg px-3 py-1 text-xs font-semibold transition"
                      [class]="
                        ruleBuilderMode() === 'batch'
                          ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      "
                    >
                      Par IBAN & motifs ({{ ruleDrafts().length }})
                    </button>
                    <button
                      type="button"
                      (click)="ruleBuilderMode.set('single_keyword')"
                      class="rounded-lg px-3 py-1 text-xs font-semibold transition"
                      [class]="
                        ruleBuilderMode() === 'single_keyword'
                          ? 'bg-white text-indigo-700 shadow-xs dark:bg-slate-900 dark:text-indigo-300'
                          : 'text-slate-500 hover:text-slate-800 dark:text-slate-400'
                      "
                    >
                      1 seule règle mot-clé
                    </button>
                  </div>
                </div>

                @if (ruleBuilderMode() === 'batch') {
                  <p class="mb-3 text-xs text-slate-500 dark:text-slate-400">
                    Chaque IBAN distinct crée sa propre règle IBAN vers la catégorie choisie (idéal pour
                    plusieurs restaurants ou pharmacies). Les paiements carte sans IBAN créent une règle
                    par mot-clé éditable.
                  </p>

                  <div class="space-y-2.5">
                    @for (draft of ruleDrafts(); track draft.id; let i = $index) {
                      <div
                        class="rounded-2xl border p-3 transition"
                        [class]="
                          draft.enabled
                            ? 'border-slate-200 bg-slate-50/70 dark:border-slate-700 dark:bg-slate-800/50'
                            : 'border-slate-100 bg-slate-50/30 opacity-55 dark:border-slate-800 dark:bg-slate-900'
                        "
                      >
                        <div class="grid grid-cols-1 gap-2.5 sm:grid-cols-12 sm:items-end">
                          <!-- Checkbox + Type -->
                          <div class="flex items-center gap-2 sm:col-span-3">
                            <input
                              type="checkbox"
                              [(ngModel)]="draft.enabled"
                              [name]="'draft_en_' + i"
                              class="h-4 w-4 rounded border-slate-300 text-indigo-600"
                            />
                            <div class="min-w-0 flex-1">
                              <label class="mb-0.5 block text-[10px] font-medium text-slate-500">
                                Type
                              </label>
                              <select
                                [(ngModel)]="draft.ruleType"
                                (ngModelChange)="onDraftTypeChanged(draft, $event)"
                                [name]="'draft_type_' + i"
                                class="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-xs font-medium text-slate-900 dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                              >
                                @if (draft.iban) {
                                  <option value="iban">IBAN</option>
                                }
                                <option value="keyword">Mot-clé</option>
                              </select>
                            </div>
                          </div>

                          <!-- Motif / IBAN -->
                          <div class="sm:col-span-5">
                            <div class="mb-0.5 flex items-center justify-between">
                              <label class="text-[10px] font-medium text-slate-500">
                                {{ draft.ruleType === 'iban' ? 'IBAN cible' : 'Mot-clé / Motif' }}
                              </label>
                              @if (draft.ruleType === 'keyword') {
                                <label class="inline-flex cursor-pointer items-center gap-1 text-[10px] text-slate-500">
                                  <input
                                    type="checkbox"
                                    [(ngModel)]="draft.isRegex"
                                    [name]="'draft_rx_' + i"
                                    class="rounded border-slate-300 text-indigo-600"
                                  />
                                  Regex
                                </label>
                              }
                            </div>
                            <input
                              type="text"
                              [(ngModel)]="draft.pattern"
                              [name]="'draft_pat_' + i"
                              [readonly]="draft.ruleType === 'iban'"
                              class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 read-only:bg-slate-100 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:read-only:bg-slate-800/70"
                            />
                          </div>

                          <!-- Nom commerçant -->
                          <div class="sm:col-span-4">
                            <label class="mb-0.5 block text-[10px] font-medium text-slate-500">
                              Nom du commerçant
                            </label>
                            <input
                              type="text"
                              [(ngModel)]="draft.merchant"
                              [name]="'draft_merch_' + i"
                              placeholder="Nom propre…"
                              class="w-full rounded-lg border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                            />
                          </div>
                        </div>

                        <div class="mt-2 flex flex-wrap items-center gap-2 text-[11px] text-slate-500 dark:text-slate-400">
                          <span>
                            <strong>{{ draftProjectMatchCount(draft) }}</strong> opération(s)
                            correspondante(s) dans le budget
                          </span>
                          @if (draft.alreadyExists) {
                            <span
                              class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                            >
                              Règle existante (sera mise à jour)
                            </span>
                          }
                          @if (draft.enabled && draft.pattern.trim() && draftProjectMatchCount(draft) === 0) {
                            <span class="font-semibold text-rose-600 dark:text-rose-400">
                              Aucune correspondance
                            </span>
                          }
                        </div>
                      </div>
                    }
                  </div>
                } @else {
                  <!-- Mode 1 seule règle mot-clé -->
                  <div
                    class="space-y-3 rounded-2xl border border-slate-200 bg-slate-50/70 p-4 dark:border-slate-700 dark:bg-slate-800/50"
                  >
                    <p class="text-xs text-slate-500 dark:text-slate-400">
                      Créez une seule règle par mot-clé (ex. « Amazon » ou « Pharmacie ») qui s’appliquera
                      automatiquement à toutes les opérations présentes et futures contenant ce texte.
                    </p>

                    <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <div class="mb-1 flex items-center justify-between">
                          <label class="text-xs font-medium text-slate-600 dark:text-slate-300">
                            Mot-clé ou Regex
                          </label>
                          <label class="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-500">
                            <input
                              type="checkbox"
                              [(ngModel)]="singleKwIsRegex"
                              class="rounded border-slate-300 text-indigo-600"
                            />
                            Regex
                          </label>
                        </div>
                        <input
                          type="text"
                          [(ngModel)]="singleKwPattern"
                          placeholder="Ex : Amazon, Pharmacie…"
                          class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>

                      <div>
                        <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-300">
                          Nom du commerçant
                        </label>
                        <input
                          type="text"
                          [(ngModel)]="singleKwMerchant"
                          placeholder="Ex : Amazon"
                          class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                      </div>
                    </div>

                    <div class="text-xs text-slate-600 dark:text-slate-300">
                      @if (singleKwPattern.trim()) {
                        @let singleStats = singleKeywordMatchStats();
                        @if (singleStats.invalidRegex) {
                          <span class="font-semibold text-rose-600 dark:text-rose-400">
                            Expression régulière invalide.
                          </span>
                        } @else {
                          Correspond à
                          <strong class="text-indigo-600 dark:text-indigo-400">
                            {{ singleStats.totalMatches }}
                          </strong>
                          opération(s) dans le budget (dont
                          <strong>{{ singleStats.selectedMatches }}</strong> /
                          {{ modalSourceTransactions().length }} sélectionnée(s)).
                        }
                      } @else {
                        <span class="text-slate-400">Saisissez un motif pour voir les correspondances.</span>
                      }
                    </div>
                  </div>
                }
              </div>

              <!-- Option si des transactions sélectionnées étaient forcées manuellement -->
              @if (ruleTargetAction() === 'categorize' && modalManualOverrideCount() > 0) {
                <label
                  class="flex cursor-pointer items-center gap-2.5 rounded-xl border border-indigo-200 bg-indigo-50/60 px-3.5 py-2.5 text-xs text-indigo-900 dark:border-indigo-900 dark:bg-indigo-950/40 dark:text-indigo-200"
                >
                  <input
                    type="checkbox"
                    [(ngModel)]="clearManualOverridesOnSave"
                    class="h-4 w-4 rounded border-indigo-300 text-indigo-600"
                  />
                  <span>
                    Appliquer aussi les nouvelles règles aux
                    <strong>{{ modalManualOverrideCount() }}</strong> transaction(s) précédemment
                    forcée(s) manuellement
                  </span>
                </label>
              }
            </div>

            <!-- Pied de modale -->
            <div
              class="flex flex-col gap-3 border-t border-slate-100 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-800/50 sm:flex-row sm:items-center sm:justify-between"
            >
              <p class="text-xs text-slate-600 dark:text-slate-300">
                @if (ruleTargetAction() === 'ignore') {
                  <strong>{{ modalActionRuleCount() }}</strong> règle(s) →
                  <span class="font-semibold text-amber-700 dark:text-amber-300">
                    Liste d’exclusion (ignorer)
                  </span>
                } @else if (modalCategoryId) {
                  <strong>{{ modalActionRuleCount() }}</strong> règle(s) →
                  <span class="font-semibold text-slate-900 dark:text-white">
                    {{ state.getCategoryFullLabel(modalCategoryId) }}
                  </span>
                } @else {
                  Sélectionnez une catégorie cible pour continuer.
                }
              </p>

              <div class="flex items-center justify-end gap-2">
                <button
                  type="button"
                  (click)="closeRuleModal()"
                  class="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
                >
                  Annuler
                </button>
                <button
                  type="button"
                  (click)="submitRuleModal()"
                  [disabled]="!canSubmitRuleModal() || state.isSaving()"
                  class="rounded-xl px-5 py-2 text-xs font-semibold text-white shadow-xs transition disabled:cursor-not-allowed disabled:opacity-50"
                  [class]="
                    ruleTargetAction() === 'ignore'
                      ? 'bg-amber-600 hover:bg-amber-500'
                      : 'bg-indigo-600 hover:bg-indigo-500'
                  "
                >
                  @if (state.isSaving()) {
                    Enregistrement…
                  } @else if (ruleTargetAction() === 'ignore') {
                    Ignorer ({{ modalActionRuleCount() }} règle(s))
                  } @else {
                    Enregistrer {{ modalActionRuleCount() }} règle(s)
                  }
                </button>
              </div>
            </div>
          </div>
        </div>
      }

      <!-- MENU CONTEXTUEL "..." D'UNE CATÉGORIE -->
      @if (openCategoryMenu(); as menu) {
        <div class="fixed inset-0 z-40" (click)="closeCategoryMenu()"></div>
        <div
          class="fixed z-50 w-52 overflow-hidden rounded-2xl border border-slate-200 bg-white py-1.5 shadow-xl dark:border-slate-700 dark:bg-slate-900"
          [style.top.px]="menu.top"
          [style.left.px]="menu.left"
          (click)="$event.stopPropagation()"
        >
          <div
            class="flex items-center gap-2 border-b border-slate-100 px-3 py-2 text-[11px] font-semibold text-slate-500 dark:border-slate-800 dark:text-slate-400"
          >
            <span
              class="h-2.5 w-2.5 shrink-0 rounded-full"
              [style.background-color]="menu.category.color"
            ></span>
            <span class="truncate">{{ menu.category.name }}</span>
          </div>

          <button
            type="button"
            (click)="openEditCategoryModal(menu.category)"
            class="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-slate-700 transition hover:bg-slate-50 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            <svg class="h-4 w-4 text-slate-400" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M16.862 4.487l1.687-1.688a1.875 1.875 0 112.652 2.652L10.582 16.07a4.5 4.5 0 01-1.897 1.13L6 18l.8-2.685a4.5 4.5 0 011.13-1.897l8.932-8.931zm0 0L19.5 7.125"
              />
            </svg>
            Modifier la catégorie
          </button>

          <button
            type="button"
            (click)="openAddSubcategoryModal(menu.category)"
            class="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-indigo-700 transition hover:bg-indigo-50/70 dark:text-indigo-300 dark:hover:bg-indigo-950/50"
          >
            <svg class="h-4 w-4 text-indigo-500" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
            </svg>
            Ajouter une sous-catégorie
          </button>

          <div class="my-1 border-t border-slate-100 dark:border-slate-800"></div>

          <button
            type="button"
            (click)="deleteCategoryFromMenu(menu.category)"
            [disabled]="state.isSaving()"
            class="flex w-full items-center gap-2.5 px-3 py-2 text-left text-xs font-medium text-rose-600 transition hover:bg-rose-50 disabled:opacity-50 dark:text-rose-400 dark:hover:bg-rose-950/40"
          >
            <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
              <path
                stroke-linecap="round"
                stroke-linejoin="round"
                d="M14.74 9l-.346 9m-4.788 0L9.26 9m9.968-3.21c.342.052.682.107 1.022.166m-1.022-.165L18.16 19.673a2.25 2.25 0 01-2.244 2.077H8.084a2.25 2.25 0 01-2.244-2.077L4.772 5.79m14.456 0a48.108 48.108 0 00-3.478-.397m-12 .562c.34-.059.68-.114 1.022-.165m0 0a48.11 48.11 0 013.478-.397m7.5 0v-.916c0-1.18-.91-2.164-2.09-2.201a51.964 51.964 0 00-3.32 0c-1.18.037-2.09 1.022-2.09 2.201v.916m7.5 0a48.667 48.667 0 00-7.5 0"
              />
            </svg>
            Supprimer
          </button>
        </div>
      }

      <!-- MODALE : CRÉER / MODIFIER UNE CATÉGORIE OU SOUS-CATÉGORIE -->
      @if (isCategoryModalOpen()) {
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          (click)="closeCategoryModal()"
        >
          <form
            (ngSubmit)="saveCategoryModal()"
            (click)="$event.stopPropagation()"
            class="flex max-h-[90vh] w-full max-w-lg flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <!-- En-tête -->
            <div
              class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4 dark:border-slate-800"
            >
              <div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">
                  @if (editingCategoryId()) {
                    Modifier la catégorie
                  } @else if (catFormParentId) {
                    Nouvelle sous-catégorie
                  } @else {
                    Nouvelle catégorie
                  }
                </h2>
                <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Sauvegardé automatiquement dans <code class="font-mono">regles.json</code> sur Google Drive.
                </p>
              </div>
              <button
                type="button"
                (click)="closeCategoryModal()"
                aria-label="Fermer"
                class="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <!-- Champs -->
            <div class="space-y-4 overflow-y-auto px-6 py-5">
              <!-- Nom -->
              <div>
                <label class="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Nom de la catégorie
                </label>
                <input
                  type="text"
                  name="catFormName"
                  [(ngModel)]="catFormName"
                  placeholder="Ex : Restaurants, Pharmacie, Abonnements…"
                  required
                  class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <!-- Niveau / Catégorie parente -->
              <div>
                <label class="mb-1 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Catégorie parente
                </label>
                <select
                  name="catFormParentId"
                  [(ngModel)]="catFormParentId"
                  (ngModelChange)="onCategoryParentChanged($event)"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3.5 py-2.5 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Aucune — Catégorie principale (racine)</option>
                  @for (opt of availableCategoryParents(); track opt.category.id) {
                    <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                  }
                </select>
              </div>

              <!-- Couleur + Palette -->
              <div>
                <label class="mb-1.5 block text-xs font-semibold text-slate-700 dark:text-slate-200">
                  Couleur
                </label>
                <div class="flex items-center gap-3">
                  <input
                    type="color"
                    name="catFormColor"
                    [(ngModel)]="catFormColor"
                    class="h-9 w-12 cursor-pointer rounded-lg border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
                  />
                  <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {{ catFormColor }}
                  </span>
                </div>
                <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
                  @for (swatch of colorPalette; track swatch) {
                    <button
                      type="button"
                      (click)="catFormColor = swatch"
                      class="h-6 w-6 rounded-full transition hover:scale-110"
                      [style.background-color]="swatch"
                      [class.ring-2]="catFormColor.toLowerCase() === swatch.toLowerCase()"
                      [class.ring-offset-2]="catFormColor.toLowerCase() === swatch.toLowerCase()"
                      [class.ring-slate-900]="catFormColor.toLowerCase() === swatch.toLowerCase()"
                      [class.dark:ring-white]="catFormColor.toLowerCase() === swatch.toLowerCase()"
                      [attr.aria-label]="'Couleur ' + swatch"
                    ></button>
                  }
                </div>
              </div>

              <!-- Transfert interne -->
              <label class="inline-flex cursor-pointer items-center gap-2.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  name="catFormIsInternalTransfer"
                  [(ngModel)]="catFormIsInternalTransfer"
                  class="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                Transfert interne (excluable dans le tableau de bord)
              </label>
            </div>

            <!-- Pied de modale -->
            <div
              class="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-6 py-4 dark:border-slate-800 dark:bg-slate-800/50"
            >
              <button
                type="button"
                (click)="closeCategoryModal()"
                class="rounded-xl border border-slate-200 bg-white px-4 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                type="submit"
                [disabled]="state.isSaving() || !catFormName.trim()"
                class="rounded-xl bg-indigo-600 px-5 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                @if (state.isSaving()) {
                  Enregistrement…
                } @else {
                  {{ editingCategoryId() ? 'Mettre à jour' : 'Créer' }}
                }
              </button>
            </div>
          </form>
        </div>
      }

      <!-- PETITE POPUP : GROUPER DES IBAN (choisir un groupe existant ou en créer un nouveau) -->
      @if (isIbanGroupModalOpen()) {
        <div
          class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
          (click)="closeIbanGroupModal()"
        >
          <form
            (ngSubmit)="submitIbanGroupModal()"
            (click)="$event.stopPropagation()"
            class="flex max-h-[88vh] w-full max-w-md flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          >
            <!-- En-tête -->
            <div
              class="flex items-start justify-between gap-3 border-b border-slate-100 px-5 py-4 dark:border-slate-800"
            >
              <div>
                <h2 class="text-base font-bold text-slate-900 dark:text-white">
                  Grouper des IBAN
                </h2>
                <p class="mt-0.5 text-xs text-slate-500 dark:text-slate-400">
                  Regroupez plusieurs IBAN d’un même commerçant (ex. un restaurant qui a changé de
                  compte) pour cumuler facilement vos dépenses.
                </p>
              </div>
              <button
                type="button"
                (click)="closeIbanGroupModal()"
                aria-label="Fermer"
                class="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <svg class="h-4 w-4" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>

            <!-- Corps scrollable -->
            <div class="flex-1 space-y-4 overflow-y-auto px-5 py-4">
              <!-- IBAN sélectionnés -->
              <div class="rounded-2xl border border-slate-200/80 bg-slate-50/80 p-3 dark:border-slate-800 dark:bg-slate-800/40">
                <p class="mb-2 text-[11px] font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {{ ibanGroupModalPreview().length }} IBAN à regrouper
                </p>
                <ul class="max-h-28 space-y-1.5 overflow-y-auto pr-1 text-xs">
                  @for (item of ibanGroupModalPreview(); track item.iban) {
                    <li class="flex items-center justify-between gap-2">
                      <div class="min-w-0">
                        <span class="block truncate font-semibold text-slate-800 dark:text-slate-100">
                          {{ item.label }}
                        </span>
                        <span class="font-mono text-[10px] text-slate-500 dark:text-slate-400">
                          {{ formatIbanShort(item.iban) }}
                        </span>
                      </div>
                      <div class="flex shrink-0 items-center gap-1.5">
                        @if (item.currentGroup) {
                          <span
                            class="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:bg-teal-950 dark:text-teal-300"
                          >
                            {{ item.currentGroup.name }}
                          </span>
                        }
                        <span class="text-[10px] text-slate-400">({{ item.txCount }}×)</span>
                      </div>
                    </li>
                  }
                </ul>
                @if (ibanGroupModalNoIbanCount() > 0) {
                  <p class="mt-2 border-t border-slate-200/70 pt-1.5 text-[11px] text-amber-700 dark:border-slate-700 dark:text-amber-300">
                    {{ ibanGroupModalNoIbanCount() }} opération(s) sans IBAN ignorée(s).
                  </p>
                }
              </div>

              <!-- Option 1 : Choisir un groupe existant -->
              @if (state.ibanGroups().length > 0) {
                <div class="space-y-2">
                  <div class="flex items-center justify-between gap-2">
                    <span class="text-xs font-semibold text-slate-700 dark:text-slate-200">
                      Groupe existant ({{ state.ibanGroups().length }})
                    </span>
                    <a
                      routerLink="/rules"
                      [queryParams]="{ tab: 'groups' }"
                      (click)="closeIbanGroupModal()"
                      class="text-[11px] font-medium text-teal-700 hover:underline dark:text-teal-400"
                    >
                      Gérer →
                    </a>
                  </div>

                  @if (state.ibanGroups().length > 5) {
                    <input
                      type="search"
                      name="ibanGroupSearch"
                      [ngModel]="ibanGroupSearchText()"
                      (ngModelChange)="ibanGroupSearchText.set($event)"
                      placeholder="Filtrer les groupes…"
                      class="w-full rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                    />
                  }

                  <div class="max-h-40 space-y-1.5 overflow-y-auto pr-0.5">
                    @for (grp of filteredExistingIbanGroups(); track grp.id) {
                      @let isPicked = ibanGroupModalMode() === 'existing' && selectedIbanGroupId() === grp.id;
                      <button
                        type="button"
                        (click)="selectExistingIbanGroup(grp.id)"
                        class="flex w-full items-center justify-between gap-2 rounded-xl border px-3 py-2 text-left text-xs transition"
                        [class]="
                          isPicked
                            ? 'border-teal-500 bg-teal-50/80 text-teal-900 ring-1 ring-teal-500/40 dark:border-teal-500 dark:bg-teal-950/60 dark:text-teal-100'
                            : 'border-slate-200 bg-white text-slate-700 hover:border-slate-300 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200 dark:hover:bg-slate-800'
                        "
                      >
                        <span class="flex min-w-0 items-center gap-2">
                          <span
                            class="flex h-4 w-4 shrink-0 items-center justify-center rounded-full border"
                            [class]="
                              isPicked
                                ? 'border-teal-600 bg-teal-600 text-white'
                                : 'border-slate-300 dark:border-slate-600'
                            "
                          >
                            @if (isPicked) {
                              <svg class="h-2.5 w-2.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="3">
                                <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
                              </svg>
                            }
                          </span>
                          <span class="truncate font-semibold">{{ grp.name }}</span>
                        </span>
                        <span
                          class="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {{ grp.ibans.length }} IBAN
                        </span>
                      </button>
                    } @empty {
                      <p class="py-2 text-center text-xs text-slate-400">
                        Aucun groupe ne correspond à ce filtre.
                      </p>
                    }
                  </div>
                </div>
              }

              <!-- Option 2 : Créer un nouveau groupe -->
              <div
                class="rounded-2xl border p-3 transition"
                [class]="
                  ibanGroupModalMode() === 'new'
                    ? 'border-teal-500 bg-teal-50/40 ring-1 ring-teal-500/30 dark:border-teal-600 dark:bg-teal-950/30'
                    : 'border-slate-200 bg-white dark:border-slate-700 dark:bg-slate-950'
                "
              >
                <label class="mb-2 flex cursor-pointer items-center gap-2 text-xs font-semibold text-slate-800 dark:text-slate-100">
                  <input
                    type="radio"
                    name="ibanGroupMode"
                    [checked]="ibanGroupModalMode() === 'new'"
                    (change)="ibanGroupModalMode.set('new')"
                    class="h-3.5 w-3.5 border-slate-300 text-teal-600 focus:ring-teal-500"
                  />
                  Créer un nouveau groupe
                </label>
                <input
                  type="text"
                  name="newIbanGroupName"
                  [ngModel]="newIbanGroupName()"
                  (ngModelChange)="newIbanGroupName.set($event); ibanGroupModalMode.set('new')"
                  (focus)="ibanGroupModalMode.set('new')"
                  placeholder="Ex : Pizzeria Mario, Pharmacie du Centre…"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                />
              </div>
            </div>

            <!-- Pied de popup -->
            <div
              class="flex items-center justify-end gap-2 border-t border-slate-100 bg-slate-50 px-5 py-3.5 dark:border-slate-800 dark:bg-slate-800/50"
            >
              <button
                type="button"
                (click)="closeIbanGroupModal()"
                class="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                type="submit"
                [disabled]="!canSubmitIbanGroupModal() || state.isSaving()"
                class="rounded-xl bg-teal-600 px-4 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-teal-500 disabled:cursor-not-allowed disabled:opacity-50"
              >
                @if (state.isSaving()) {
                  Enregistrement…
                } @else if (ibanGroupModalMode() === 'new') {
                  Créer le groupe
                } @else {
                  Ajouter au groupe
                }
              </button>
            </div>
          </form>
        </div>
      }

      <!-- MODALE : DÉTAIL COMPLET D'UNE TRANSACTION -->
      <app-transaction-detail-modal
        [transaction]="detailTransaction()"
        [showRuleAction]="true"
        [showGroupAction]="true"
        (closed)="closeTransactionDetail()"
        (createRuleRequested)="onDetailCreateRule($event)"
        (groupIbanRequested)="onDetailGroupIban($event)"
      />
    </div>
  `,
})
export class TransactionsComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;
  readonly colorPalette = CATEGORY_COLOR_PALETTE;

  // Navigation / filtres catégories
  readonly selectedCategory = signal<string>(UNCATEGORIZED_ID);
  readonly categoryFilterText = signal<string>('');
  readonly collapsedParents = signal<Set<string>>(new Set());

  // Menu "..." & Modale CRUD catégories
  readonly openCategoryMenu = signal<{ category: Category; top: number; left: number } | null>(
    null,
  );
  readonly isCategoryModalOpen = signal<boolean>(false);
  readonly editingCategoryId = signal<string | null>(null);
  catFormName = '';
  catFormParentId = '';
  catFormColor = '#3b82f6';
  catFormIsInternalTransfer = false;

  // Recherche, filtres avancés & affichage transactions
  readonly searchText = signal<string>('');
  readonly searchAllCategories = signal<boolean>(false);
  readonly selectedAccountIban = signal<string>('all');
  readonly selectedFileTag = signal<string>('all');
  readonly minAmount = signal<string | number | null>(null);
  readonly maxAmount = signal<string | number | null>(null);
  readonly dateFrom = signal<string | null>(null);
  readonly dateTo = signal<string | null>(null);
  readonly ignoredFilter = signal<IgnoredFilterMode>('exclude');
  readonly filtersExpanded = signal<boolean>(false);
  readonly viewMode = signal<ViewMode>('list');
  readonly sortMode = signal<SortMode>('date_desc');
  readonly pageSize = signal<number>(50);
  readonly expandedGroups = signal<Set<string>>(new Set());

  // Sélection multiple
  readonly selectedIds = signal<Set<string>>(new Set());
  private lastClickedTxIndex: number | null = null;
  quickManualCategoryId = '';

  // Modale de création de jeu de règles
  readonly isRuleModalOpen = signal<boolean>(false);
  readonly modalSourceTransactions = signal<Transaction[]>([]);
  readonly ruleTargetAction = signal<RuleTargetAction>('categorize');
  readonly ruleBuilderMode = signal<RuleBuilderMode>('batch');
  readonly ruleDrafts = signal<ProposedRuleDraft[]>([]);
  modalCategoryId = '';
  singleKwPattern = '';
  singleKwMerchant = '';
  singleKwIsRegex = false;
  clearManualOverridesOnSave = true;

  // Popup de regroupement d'IBAN
  readonly isIbanGroupModalOpen = signal<boolean>(false);
  readonly ibanGroupModalSourceTxs = signal<Transaction[]>([]);
  readonly ibanGroupModalMode = signal<IbanGroupModalMode>('new');
  readonly selectedIbanGroupId = signal<string>('');
  readonly newIbanGroupName = signal<string>('');
  readonly ibanGroupSearchText = signal<string>('');

  // Modale de détail complet d'une transaction
  readonly detailTransaction = signal<Transaction | null>(null);

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const catParam = params.get('category');
    const ignoredParam = params.get('ignored');
    let hasAdvancedParam = false;

    if (ignoredParam === 'only') {
      this.ignoredFilter.set('only');
      hasAdvancedParam = true;
    } else if (ignoredParam === '1' || ignoredParam === 'true' || ignoredParam === 'include') {
      this.ignoredFilter.set('include');
      hasAdvancedParam = true;
    }

    if (catParam) {
      this.selectedCategory.set(catParam);
    } else if (this.ignoredFilter() === 'only') {
      this.selectedCategory.set('all');
    } else if (this.state.uncategorizedCount() > 0) {
      this.selectedCategory.set(UNCATEGORIZED_ID);
    } else {
      this.selectedCategory.set('all');
    }

    const qParam = params.get('q');
    if (qParam) {
      this.searchText.set(qParam);
    }

    const fromParam = params.get('from');
    if (fromParam) {
      this.dateFrom.set(fromParam);
      hasAdvancedParam = true;
    }

    const toParam = params.get('to');
    if (toParam) {
      this.dateTo.set(toParam);
      hasAdvancedParam = true;
    }

    const accountParam = params.get('account');
    if (accountParam) {
      this.selectedAccountIban.set(accountParam);
      hasAdvancedParam = true;
    }

    const tagParam = params.get('tag');
    if (tagParam) {
      this.selectedFileTag.set(tagParam);
      hasAdvancedParam = true;
    }

    const minParam = params.get('min');
    if (minParam !== null && minParam !== '') {
      this.minAmount.set(minParam);
      hasAdvancedParam = true;
    }

    const maxParam = params.get('max');
    if (maxParam !== null && maxParam !== '') {
      this.maxAmount.set(maxParam);
      hasAdvancedParam = true;
    }

    if (hasAdvancedParam) {
      this.filtersExpanded.set(true);
    }
  }

  /** Base des transactions selon le filtre des transferts ignorés */
  readonly baseTransactions = computed<Transaction[]>(() => {
    switch (this.ignoredFilter()) {
      case 'only':
        return this.state.ignoredTransactions();
      case 'include':
        return this.state.transactions();
      case 'exclude':
      default:
        return this.state.activeTransactions();
    }
  });

  /** Répartition par compte (IBAN de compte / tag) pour le filtrage rapide */
  readonly accountSummaryPills = computed(() => {
    const source = this.baseTransactions();
    const map = new Map<string, { key: string; label: string; color: string; count: number }>();

    for (const tx of source) {
      const iban = tx.accountIban?.trim() || '__missing__';
      const tag = this.state.getTransactionFileTag(tx);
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
  });

  /** Transactions filtrées par les filtres avancés (compte, tag, montants, période, transferts ignorés) */
  readonly attributeFilteredBase = computed<Transaction[]>(() => {
    const accountFilter = this.selectedAccountIban();
    const fileTagFilter = this.selectedFileTag();
    const from = this.dateFrom();
    const to = this.dateTo();
    const min = this.parseOptionalNumber(this.minAmount());
    const max = this.parseOptionalNumber(this.maxAmount());

    return this.baseTransactions().filter((tx) => {
      if (from && tx.date < from) return false;
      if (to && tx.date > to) return false;

      if (accountFilter !== 'all') {
        const txAccKey = tx.accountIban?.trim() || '__missing__';
        if (txAccKey !== accountFilter) return false;
      }

      if (fileTagFilter !== 'all') {
        const txFileTag = this.state.getTransactionFileTag(tx);
        if (fileTagFilter === 'untagged' && txFileTag) return false;
        if (fileTagFilter !== 'untagged' && txFileTag?.id !== fileTagFilter) return false;
      }

      if (min !== null && tx.amount < min) return false;
      if (max !== null && tx.amount > max) return false;

      return true;
    });
  });

  /** Nombre de filtres avancés actuellement actifs */
  readonly activeAdvancedFilterCount = computed<number>(() => {
    let count = 0;
    if (this.selectedAccountIban() !== 'all') count++;
    if (this.selectedFileTag() !== 'all') count++;
    if (this.parseOptionalNumber(this.minAmount()) !== null) count++;
    if (this.parseOptionalNumber(this.maxAmount()) !== null) count++;
    if (this.dateFrom()) count++;
    if (this.dateTo()) count++;
    if (this.ignoredFilter() !== 'exclude') count++;
    return count;
  });

  readonly hasActiveAdvancedFilters = computed<boolean>(
    () => this.activeAdvancedFilterCount() > 0,
  );

  readonly selectedAccountLabel = computed<string>(() => {
    const key = this.selectedAccountIban();
    if (key === 'all') return '';
    const pill = this.accountSummaryPills().find((p) => p.key === key);
    if (pill) return pill.label;
    return key === '__missing__' ? 'Compte non renseigné' : key;
  });

  readonly selectedFileTagLabel = computed<string>(() => {
    const id = this.selectedFileTag();
    if (id === 'all') return '';
    if (id === 'untagged') return 'Sans tag';
    return this.state.fileTags().find((t) => t.id === id)?.name ?? id;
  });

  /** Statistiques des transactions non catégorisées (dans le périmètre filtré) */
  readonly uncategorizedStats = computed(() => {
    const validIds = new Set(this.state.rules().categories.map((c) => c.id));
    const list = this.attributeFilteredBase().filter((tx) =>
      this.engine.isUncategorized(tx, validIds),
    );
    const net = list.reduce((s, tx) => s + tx.amount, 0);
    return { count: list.length, net };
  });

  /** Arbre récursif enrichi des compteurs & totaux cumulés par catégorie */
  readonly categoryTreeStats = computed<CategoryTreeStatNode[]>(() => {
    const txs = this.attributeFilteredBase();
    const countsById = new Map<string, { count: number; net: number; absTotal: number }>();

    for (const tx of txs) {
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

    return this.state.categoryTree().map((root) => buildStats(root));
  });

  /** Arbre filtré récursivement par le champ de filtre des catégories */
  readonly filteredCategoryTree = computed<CategoryTreeStatNode[]>(() => {
    const q = normalizeSearchText(this.categoryFilterText());
    const tree = this.categoryTreeStats();
    if (!q) return tree;

    const filterNodes = (nodes: CategoryTreeStatNode[]): CategoryTreeStatNode[] => {
      const result: CategoryTreeStatNode[] = [];
      for (const node of nodes) {
        if (normalizeSearchText(node.category.name).includes(q)) {
          result.push(node);
        } else {
          const matchingChildren = filterNodes(node.children);
          if (matchingChildren.length > 0) {
            result.push({ ...node, children: matchingChildren });
          }
        }
      }
      return result;
    };

    return filterNodes(tree);
  });

  /** Métadonnées d'affichage pour la catégorie actuellement sélectionnée */
  readonly selectedCategoryMeta = computed(() => {
    const cat = this.selectedCategory();
    if (cat === UNCATEGORIZED_ID) {
      return { label: 'Sans catégorie', color: '#f59e0b' };
    }
    if (cat === 'all') {
      return { label: 'Toutes les catégories', color: '#6366f1' };
    }
    return {
      label: this.state.getCategoryFullLabel(cat, 'Catégorie'),
      color: this.state.getCategoryColor(cat, '#6366f1'),
    };
  });

  /** Transactions correspondant à la catégorie sélectionnée + filtres avancés (avant recherche texte) */
  readonly categoryScopedTransactions = computed<Transaction[]>(() => {
    const cat = this.selectedCategory();
    const scopedBase = this.attributeFilteredBase();
    if (cat === 'all') return scopedBase;

    const categories = this.state.rules().categories;
    const validIds = new Set(categories.map((c) => c.id));

    if (cat === UNCATEGORIZED_ID) {
      return scopedBase.filter((tx) => this.engine.isUncategorized(tx, validIds));
    }

    const allowed = getCategoryAndDescendantIds(cat, categories);
    return scopedBase.filter((tx) => Boolean(tx.categoryId && allowed.has(tx.categoryId)));
  });

  /** Nombre de correspondances de la recherche sur TOUTES les catégories (dans le périmètre filtré) */
  readonly globalSearchMatchCount = computed<number>(() => {
    const q = normalizeSearchText(this.searchText());
    const scopedBase = this.attributeFilteredBase();
    if (!q) return scopedBase.length;
    return scopedBase.filter((tx) => this.matchesSearch(tx, q)).length;
  });

  /** Transactions filtrées (catégorie + filtres avancés + recherche texte + tri) */
  readonly filteredTransactions = computed<Transaction[]>(() => {
    const q = normalizeSearchText(this.searchText());
    const useGlobal = Boolean(q && this.searchAllCategories());
    const source = useGlobal
      ? this.attributeFilteredBase()
      : this.categoryScopedTransactions();

    const matched = q ? source.filter((tx) => this.matchesSearch(tx, q)) : [...source];

    switch (this.sortMode()) {
      case 'amount_desc':
        return matched.sort(
          (a, b) => Math.abs(b.amount) - Math.abs(a.amount) || compareTransactionsByDateDesc(a, b),
        );
      case 'name_asc':
        return matched.sort((a, b) => {
          const na = (a.merchantName || a.counterpartyName || '').toLowerCase();
          const nb = (b.merchantName || b.counterpartyName || '').toLowerCase();
          return na.localeCompare(nb) || compareTransactionsByDateDesc(a, b);
        });
      case 'date_desc':
      default:
        return matched.sort(compareTransactionsByDateDesc);
    }
  });

  readonly visibleTransactions = computed(() =>
    this.filteredTransactions().slice(0, this.pageSize()),
  );

  readonly groupedTransactions = computed<ParetoGroup[]>(() =>
    this.engine.buildTransactionGroups(this.filteredTransactions(), this.state.ibanGroups()),
  );

  readonly filteredSummary = computed(() => {
    let inflows = 0;
    let outflows = 0;
    for (const tx of this.filteredTransactions()) {
      if (tx.amount >= 0) inflows += tx.amount;
      else outflows += Math.abs(tx.amount);
    }
    return { inflows, outflows, net: inflows - outflows };
  });

  /** Transactions actuellement cochées (existantes dans le périmètre courant) */
  readonly selectedTransactions = computed<Transaction[]>(() => {
    const ids = this.selectedIds();
    if (ids.size === 0) return [];
    return this.baseTransactions().filter((tx) => ids.has(tx.id));
  });

  readonly selectionSummary = computed(() => {
    const txs = this.selectedTransactions();
    const ibans = new Set<string>();
    const stems = new Set<string>();
    let noIbanCount = 0;
    let totalSigned = 0;

    for (const tx of txs) {
      totalSigned += tx.amount;
      const iban = normalizeIban(tx.counterpartyIban);
      if (iban) {
        ibans.add(iban);
      } else {
        noIbanCount++;
        stems.add(this.engine.extractGroupStem(tx).toLowerCase());
      }
    }

    return {
      ibanCount: ibans.size,
      noIbanCount,
      estimatedRuleCount: ibans.size + stems.size,
      totalSigned,
    };
  });

  readonly allFilteredSelected = computed(() => {
    const filtered = this.filteredTransactions();
    if (filtered.length === 0) return false;
    const ids = this.selectedIds();
    return filtered.every((tx) => ids.has(tx.id));
  });

  readonly someFilteredSelected = computed(() => {
    const filtered = this.filteredTransactions();
    const ids = this.selectedIds();
    return filtered.some((tx) => ids.has(tx.id));
  });

  readonly modalManualOverrideCount = computed(
    () => this.modalSourceTransactions().filter((tx) => Boolean(tx.manualOverride)).length,
  );

  /** Tous les parents possibles (tous niveaux confondus), en excluant la catégorie éditée et ses descendants */
  readonly availableCategoryParents = computed(() => {
    const editId = this.editingCategoryId();
    const excluded = editId
      ? getCategoryAndDescendantIds(editId, this.state.rules().categories)
      : null;
    return this.state
      .flatCategoryOptions()
      .filter((opt) => !excluded || !excluded.has(opt.category.id));
  });

  readonly ibanGroupModalPreview = computed<SelectedIbanPreview[]>(() => {
    const byIban = new Map<string, { label: string; txCount: number }>();
    for (const tx of this.ibanGroupModalSourceTxs()) {
      const iban = normalizeIban(tx.counterpartyIban);
      if (!iban) continue;
      const existing = byIban.get(iban);
      if (existing) {
        existing.txCount++;
      } else {
        byIban.set(iban, {
          label: tx.merchantName?.trim() || tx.counterpartyName?.trim() || iban,
          txCount: 1,
        });
      }
    }

    return Array.from(byIban.entries()).map(([iban, info]) => ({
      iban,
      label: info.label,
      txCount: info.txCount,
      currentGroup: this.state.getIbanGroupForIban(iban),
    }));
  });

  readonly ibanGroupModalNoIbanCount = computed(
    () => this.ibanGroupModalSourceTxs().filter((tx) => !normalizeIban(tx.counterpartyIban)).length,
  );

  readonly filteredExistingIbanGroups = computed<IbanGroup[]>(() => {
    const q = normalizeSearchText(this.ibanGroupSearchText());
    const list = [...this.state.ibanGroups()].sort((a, b) => a.name.localeCompare(b.name));
    if (!q) return list;
    return list.filter(
      (g) =>
        normalizeSearchText(g.name).includes(q) ||
        g.ibans.some((i) => normalizeSearchText(i).includes(q)),
    );
  });

  readonly canSubmitIbanGroupModal = computed<boolean>(() => {
    if (this.ibanGroupModalPreview().length === 0) return false;
    if (this.ibanGroupModalMode() === 'new') {
      return Boolean(this.newIbanGroupName().trim());
    }
    return Boolean(
      this.selectedIbanGroupId() &&
        this.state.ibanGroups().some((g) => g.id === this.selectedIbanGroupId()),
    );
  });

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.openCategoryMenu()) {
      this.closeCategoryMenu();
    } else if (this.detailTransaction()) {
      this.closeTransactionDetail();
    } else if (this.isIbanGroupModalOpen()) {
      this.closeIbanGroupModal();
    } else if (this.isCategoryModalOpen()) {
      this.closeCategoryModal();
    } else if (this.isRuleModalOpen()) {
      this.closeRuleModal();
    }
  }

  openTransactionDetail(tx: Transaction): void {
    this.detailTransaction.set(tx);
  }

  closeTransactionDetail(): void {
    this.detailTransaction.set(null);
  }

  onDetailCreateRule(tx: Transaction): void {
    this.closeTransactionDetail();
    this.openRuleModalForTransactions([tx]);
  }

  onDetailGroupIban(tx: Transaction): void {
    this.closeTransactionDetail();
    this.openIbanGroupModalForTransactions([tx]);
  }

  // --- Menu "..." & CRUD Catégories ---
  toggleCategoryMenu(category: Category, event: MouseEvent): void {
    event.stopPropagation();
    const current = this.openCategoryMenu();
    if (current?.category.id === category.id) {
      this.openCategoryMenu.set(null);
      return;
    }

    const el = event.currentTarget as HTMLElement | null;
    const rect = el?.getBoundingClientRect();
    const menuWidth = 208;
    const menuHeight = 180;
    const top = rect
      ? Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - menuHeight - 8))
      : 80;
    const left = rect
      ? Math.max(8, Math.min(rect.right - menuWidth, window.innerWidth - menuWidth - 8))
      : 80;

    this.openCategoryMenu.set({ category, top, left });
  }

  closeCategoryMenu(): void {
    this.openCategoryMenu.set(null);
  }

  openCreateCategoryModal(): void {
    this.closeCategoryMenu();
    this.editingCategoryId.set(null);
    this.catFormName = '';
    this.catFormParentId = '';
    this.catFormColor = '#3b82f6';
    this.catFormIsInternalTransfer = false;
    this.isCategoryModalOpen.set(true);
  }

  openAddSubcategoryModal(parent: Category): void {
    this.closeCategoryMenu();
    this.editingCategoryId.set(null);
    this.catFormName = '';
    this.catFormParentId = parent.id;
    this.catFormColor = parent.color || '#3b82f6';
    this.catFormIsInternalTransfer = Boolean(parent.isInternalTransfer);
    this.isCategoryModalOpen.set(true);
  }

  openEditCategoryModal(cat: Category): void {
    this.closeCategoryMenu();
    this.editingCategoryId.set(cat.id);
    this.catFormName = cat.name;
    this.catFormParentId = cat.parentId ?? '';
    this.catFormColor = cat.color || '#3b82f6';
    this.catFormIsInternalTransfer = Boolean(cat.isInternalTransfer);
    this.isCategoryModalOpen.set(true);
  }

  closeCategoryModal(): void {
    this.isCategoryModalOpen.set(false);
    this.editingCategoryId.set(null);
  }

  onCategoryParentChanged(parentId: string): void {
    if (parentId && !this.editingCategoryId()) {
      const parent = this.state.categoryMap().get(parentId);
      if (parent?.color) {
        this.catFormColor = parent.color;
      }
    }
  }

  async saveCategoryModal(): Promise<void> {
    const name = this.catFormName.trim();
    if (!name) return;

    const current = this.state.rules();
    const editId = this.editingCategoryId();
    const parentId = this.catFormParentId.trim() || undefined;

    let updatedCategories: Category[];
    if (editId) {
      const forbiddenParents = getCategoryAndDescendantIds(editId, current.categories);
      updatedCategories = current.categories.map((c) => {
        if (c.id !== editId) return c;
        const next: Category = {
          ...c,
          name,
          color: this.catFormColor,
          isInternalTransfer: this.catFormIsInternalTransfer,
        };
        if (parentId && !forbiddenParents.has(parentId)) {
          next.parentId = parentId;
        } else {
          delete next.parentId;
        }
        return next;
      });
    } else {
      const prefix = parentId ? `${parentId}-` : '';
      const slugBase =
        name
          .normalize('NFD')
          .replace(/[\u0300-\u036f]/g, '')
          .toLowerCase()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-|-$/g, '') || this.state.generateId('cat');
      const slug = `${prefix}${slugBase}`;
      const uniqueId = current.categories.some((c) => c.id === slug)
        ? `${slug}-${Date.now().toString(36).slice(-4)}`
        : slug;

      const created: Category = {
        id: uniqueId,
        name,
        color: this.catFormColor,
        isInternalTransfer: this.catFormIsInternalTransfer,
      };
      if (parentId) {
        created.parentId = parentId;
      }

      updatedCategories = [...current.categories, created];
    }

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, categories: updatedCategories },
      editId ? `Catégorie « ${name} » mise à jour.` : `Catégorie « ${name} » créée.`,
    );

    if (ok) {
      if (parentId) {
        // Déplie le parent et toute sa chaîne d'ancêtres pour afficher immédiatement la nouvelle sous-catégorie
        const toExpand = [parentId, ...getCategoryAncestorIds(parentId, this.state.categoryMap())];
        this.collapsedParents.update((curr) => {
          const next = new Set(curr);
          for (const id of toExpand) next.delete(id);
          return next;
        });
      }
      this.closeCategoryModal();
    }
  }

  async deleteCategoryFromMenu(cat: Category): Promise<void> {
    this.closeCategoryMenu();
    const current = this.state.rules();
    const idsToRemove = getCategoryAndDescendantIds(cat.id, current.categories);
    const descendantCount = idsToRemove.size - 1;
    const confirmMsg =
      descendantCount > 0
        ? `Supprimer la catégorie « ${cat.name} » ainsi que ses ${descendantCount} sous-catégorie(s) ?`
        : `Supprimer la catégorie « ${cat.name} » ?`;

    if (!window.confirm(confirmMsg)) return;

    const updatedCategories = current.categories.filter((c) => !idsToRemove.has(c.id));

    const updatedIbanRules = { ...current.ibanRules };
    for (const [iban, target] of Object.entries(updatedIbanRules)) {
      if (idsToRemove.has(target.categoryId)) {
        delete updatedIbanRules[iban];
      }
    }
    const updatedKeywordRules = current.keywordRules.filter(
      (r) => !idsToRemove.has(r.categoryId),
    );

    const ok = await this.state.updateRulesAndRecategorize(
      {
        ...current,
        categories: updatedCategories,
        ibanRules: updatedIbanRules,
        keywordRules: updatedKeywordRules,
      },
      `Catégorie « ${cat.name} » supprimée.`,
    );

    if (ok && idsToRemove.has(this.selectedCategory())) {
      this.selectedCategory.set('all');
    }
  }

  // --- Navigation catégories ---
  selectCategory(categoryId: string): void {
    if (categoryId === UNCATEGORIZED_ID && this.ignoredFilter() === 'only') {
      this.ignoredFilter.set('exclude');
    }
    this.selectedCategory.set(categoryId);
    this.searchAllCategories.set(false);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  isParentExpanded(parentId: string): boolean {
    if (this.categoryFilterText().trim()) return true;
    return !this.collapsedParents().has(parentId);
  }

  areAllParentsExpanded(): boolean {
    const expandableIds = this.collectExpandableCategoryIds(this.categoryTreeStats());
    if (expandableIds.length === 0) return true;
    const collapsed = this.collapsedParents();
    return expandableIds.every((id) => !collapsed.has(id));
  }

  toggleParentExpanded(parentId: string): void {
    this.collapsedParents.update((curr) => {
      const next = new Set(curr);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  }

  toggleAllCategoriesExpanded(): void {
    if (this.areAllParentsExpanded()) {
      this.collapsedParents.set(new Set(this.collectExpandableCategoryIds(this.categoryTreeStats())));
    } else {
      this.collapsedParents.set(new Set());
    }
  }

  private collectExpandableCategoryIds(nodes: CategoryTreeStatNode[]): string[] {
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

  // --- Recherche, filtres avancés & affichage ---
  onSearchChange(value: string): void {
    this.searchText.set(value);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
    if (!value.trim()) {
      this.searchAllCategories.set(false);
    }
  }

  clearSearch(): void {
    this.searchText.set('');
    this.searchAllCategories.set(false);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onAccountFilterChange(accountKey: string): void {
    this.selectedAccountIban.set(accountKey);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  toggleAccountFilter(accountKey: string): void {
    const next = this.selectedAccountIban() === accountKey ? 'all' : accountKey;
    this.onAccountFilterChange(next);
  }

  onFileTagFilterChange(tagId: string): void {
    this.selectedFileTag.set(tagId);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onMinAmountChange(value: string | number | null): void {
    this.minAmount.set(value);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onMaxAmountChange(value: string | number | null): void {
    this.maxAmount.set(value);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onDateFromChange(value: string | null): void {
    this.dateFrom.set(value || null);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onDateToChange(value: string | null): void {
    this.dateTo.set(value || null);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  onIgnoredFilterChange(mode: IgnoredFilterMode): void {
    this.ignoredFilter.set(mode);
    if (mode === 'only' && this.selectedCategory() === UNCATEGORIZED_ID) {
      this.selectedCategory.set('all');
    }
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  toggleIgnoredTransfersView(): void {
    if (this.ignoredFilter() === 'only') {
      this.onIgnoredFilterChange('exclude');
    } else {
      this.onIgnoredFilterChange('only');
      this.filtersExpanded.set(true);
    }
  }

  resetAdvancedFilters(): void {
    this.selectedAccountIban.set('all');
    this.selectedFileTag.set('all');
    this.minAmount.set(null);
    this.maxAmount.set(null);
    this.dateFrom.set(null);
    this.dateTo.set(null);
    this.ignoredFilter.set('exclude');
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  resetAllFilters(): void {
    this.searchText.set('');
    this.searchAllCategories.set(false);
    this.resetAdvancedFilters();
  }

  searchByIban(iban: string): void {
    this.searchText.set(normalizeIban(iban));
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  searchByIbanGroup(group: IbanGroup): void {
    this.searchText.set(group.name);
    this.pageSize.set(50);
    this.lastClickedTxIndex = null;
  }

  showMore(): void {
    this.pageSize.update((n) => n + 50);
  }

  showAll(): void {
    this.pageSize.set(this.filteredTransactions().length);
  }

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  formatIbanShort(iban: string): string {
    const norm = normalizeIban(iban);
    return norm.replace(/(.{4})(?=.)/g, '$1 ');
  }

  getPreviewInfo(tx: Transaction, redundantLabel?: string): TransactionPreviewInfo {
    return parseTransactionPreview(tx, redundantLabel);
  }

  categoryColor(categoryId?: string): string {
    if (!categoryId || categoryId === UNCATEGORIZED_ID) return '#f59e0b';
    return this.state.getCategoryColor(categoryId, '#94a3b8');
  }

  getGroupFileTags(group: ParetoGroup): FileTag[] {
    const seen = new Map<string, FileTag>();
    for (const tx of group.transactions) {
      const tag = this.state.getTransactionFileTag(tx);
      if (tag && !seen.has(tag.id)) {
        seen.set(tag.id, tag);
      }
    }
    return Array.from(seen.values());
  }

  getSortedGroupTransactions(group: ParetoGroup): Transaction[] {
    return [...group.transactions].sort(compareTransactionsByDateDesc);
  }

  isGroupExpanded(groupKey: string): boolean {
    return this.expandedGroups().has(groupKey);
  }

  toggleExpandedGroup(groupKey: string): void {
    this.expandedGroups.update((curr) => {
      const next = new Set(curr);
      if (next.has(groupKey)) next.delete(groupKey);
      else next.add(groupKey);
      return next;
    });
  }

  // --- Sélection multiple (Liste & Groupé) ---
  isTxSelected(id: string): boolean {
    return this.selectedIds().has(id);
  }

  toggleSingleTx(id: string): void {
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  onRowCheckboxClick(txId: string, rowIndex: number, event: MouseEvent): void {
    const visible = this.visibleTransactions();
    const willSelect = !this.selectedIds().has(txId);

    if (event.shiftKey && this.lastClickedTxIndex !== null) {
      const start = Math.min(this.lastClickedTxIndex, rowIndex);
      const end = Math.max(this.lastClickedTxIndex, rowIndex);
      this.selectedIds.update((curr) => {
        const next = new Set(curr);
        for (let i = start; i <= end; i++) {
          const id = visible[i]?.id;
          if (!id) continue;
          if (willSelect) next.add(id);
          else next.delete(id);
        }
        return next;
      });
    } else {
      this.toggleSingleTx(txId);
    }

    this.lastClickedTxIndex = rowIndex;
  }

  toggleSelectAllFiltered(): void {
    const filtered = this.filteredTransactions();
    const allSelected = this.allFilteredSelected();
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      if (allSelected) {
        for (const tx of filtered) next.delete(tx.id);
      } else {
        for (const tx of filtered) next.add(tx.id);
      }
      return next;
    });
    this.lastClickedTxIndex = null;
  }

  isGroupFullySelected(group: ParetoGroup): boolean {
    const ids = this.selectedIds();
    return group.transactions.length > 0 && group.transactions.every((tx) => ids.has(tx.id));
  }

  isGroupPartiallySelected(group: ParetoGroup): boolean {
    const ids = this.selectedIds();
    const selectedCount = group.transactions.filter((tx) => ids.has(tx.id)).length;
    return selectedCount > 0 && selectedCount < group.transactions.length;
  }

  toggleGroupSelection(group: ParetoGroup): void {
    const fullySelected = this.isGroupFullySelected(group);
    this.selectedIds.update((curr) => {
      const next = new Set(curr);
      if (fullySelected) {
        for (const tx of group.transactions) next.delete(tx.id);
      } else {
        for (const tx of group.transactions) next.add(tx.id);
      }
      return next;
    });
  }

  clearSelection(): void {
    this.selectedIds.set(new Set());
    this.quickManualCategoryId = '';
    this.lastClickedTxIndex = null;
  }

  // --- Catégorisation manuelle inline & lot ---
  async onInlineCategoryOverride(tx: Transaction, categoryId: string): Promise<void> {
    if (categoryId === UNCATEGORIZED_ID) {
      await this.state.setManualCategoryOverride(tx.id, null);
    } else {
      await this.state.setManualCategoryOverride(tx.id, categoryId);
    }
  }

  async applyQuickManualBatch(): Promise<void> {
    if (!this.quickManualCategoryId) return;
    const ids = this.selectedTransactions().map((tx) => tx.id);
    if (ids.length === 0) return;

    const ok = await this.state.setManualCategoryOverrideBatch(ids, this.quickManualCategoryId);
    if (ok) {
      this.clearSelection();
    }
  }

  async ignoreGroupTransfer(group: ParetoGroup): Promise<void> {
    if (!group.iban) return;
    const source = group.sampleAccountIban;
    const msg = source
      ? `Ignorer tous les transferts bidirectionnels entre ${source} et ${group.iban} (${group.displayLabel}) ?`
      : `Ignorer tous les transferts impliquant le compte ${group.iban} (${group.displayLabel}) ?`;
    if (!window.confirm(msg)) return;

    const ok = await this.state.addIgnoredTransferRule({
      label: group.suggestedMerchant || group.displayLabel,
      source,
      destination: group.iban,
      bidirectional: true,
    });
    if (ok) {
      this.selectedIds.update((curr) => {
        const next = new Set(curr);
        for (const tx of group.transactions) next.delete(tx.id);
        return next;
      });
    }
  }

  // --- Popup de regroupement d'IBAN ---
  openIbanGroupModal(): void {
    this.openIbanGroupModalForTransactions(this.selectedTransactions());
  }

  openIbanGroupModalForTransactions(txs: Transaction[]): void {
    const withIban = txs.filter((tx) => Boolean(normalizeIban(tx.counterpartyIban)));
    if (withIban.length === 0) {
      this.toast.info(
        'Aucun IBAN détecté',
        'Sélectionnez au moins une transaction disposant d’un IBAN de contrepartie.',
      );
      return;
    }

    this.ibanGroupModalSourceTxs.set(txs);
    this.ibanGroupSearchText.set('');

    // Si l'un des IBAN sélectionnés appartient déjà à un groupe, le pré-sélectionner automatiquement
    const existingMatchedGroup = withIban
      .map((tx) => this.state.getIbanGroupForIban(tx.counterpartyIban))
      .find((g): g is IbanGroup => Boolean(g));

    const firstTx = withIban[0];
    const suggestedName =
      toCleanMerchantName(firstTx.merchantName || firstTx.counterpartyName || '') ||
      firstTx.merchantName?.trim() ||
      firstTx.counterpartyName?.trim() ||
      '';
    this.newIbanGroupName.set(suggestedName);

    if (existingMatchedGroup) {
      this.ibanGroupModalMode.set('existing');
      this.selectedIbanGroupId.set(existingMatchedGroup.id);
    } else if (this.state.ibanGroups().length > 0) {
      this.ibanGroupModalMode.set('new');
      this.selectedIbanGroupId.set(this.state.ibanGroups()[0].id);
    } else {
      this.ibanGroupModalMode.set('new');
      this.selectedIbanGroupId.set('');
    }

    this.isIbanGroupModalOpen.set(true);
  }

  closeIbanGroupModal(): void {
    this.isIbanGroupModalOpen.set(false);
  }

  selectExistingIbanGroup(groupId: string): void {
    this.selectedIbanGroupId.set(groupId);
    this.ibanGroupModalMode.set('existing');
  }

  async submitIbanGroupModal(): Promise<void> {
    if (!this.canSubmitIbanGroupModal()) return;
    const ibans = this.ibanGroupModalPreview().map((p) => p.iban);
    if (ibans.length === 0) return;

    const result =
      this.ibanGroupModalMode() === 'existing'
        ? await this.state.assignIbansToGroup({
            ibans,
            groupId: this.selectedIbanGroupId(),
          })
        : await this.state.assignIbansToGroup({
            ibans,
            newGroupName: this.newIbanGroupName().trim(),
          });

    if (result) {
      const processedIds = new Set(this.ibanGroupModalSourceTxs().map((tx) => tx.id));
      this.selectedIds.update((curr) => {
        const next = new Set(curr);
        for (const id of processedIds) next.delete(id);
        return next;
      });
      this.closeIbanGroupModal();
    }
  }

  // --- Modale de création d'un jeu de règles ---
  openRuleModal(): void {
    this.openRuleModalForTransactions(this.selectedTransactions());
  }

  openRuleModalForTransactions(txs: Transaction[]): void {
    if (txs.length === 0) return;

    const drafts = this.engine.buildRuleDraftsFromTransactions(txs, this.state.rules());
    this.modalSourceTransactions.set(txs);
    this.ruleDrafts.set(drafts);
    this.ruleTargetAction.set('categorize');
    this.ruleBuilderMode.set('batch');

    // Pré-remplit la catégorie cible si l'utilisateur consulte déjà une catégorie réelle
    const currentCat = this.selectedCategory();
    if (
      currentCat !== 'all' &&
      currentCat !== UNCATEGORIZED_ID &&
      this.state.categoryMap().has(currentCat)
    ) {
      this.modalCategoryId = currentCat;
    } else {
      this.modalCategoryId = '';
    }

    // Pré-remplit le mode "1 seule règle mot-clé" avec la recherche en cours (ex: "Amazon") ou le premier motif
    const activeSearch = this.searchText().trim();
    if (activeSearch) {
      this.singleKwPattern = activeSearch;
      this.singleKwMerchant = toCleanMerchantName(activeSearch) || activeSearch;
    } else {
      const first = drafts[0];
      this.singleKwPattern = first ? (first.ruleType === 'iban' ? first.sampleLabel : first.pattern) : '';
      this.singleKwMerchant = first?.merchant || '';
    }
    this.singleKwIsRegex = false;
    this.clearManualOverridesOnSave = true;
    this.isRuleModalOpen.set(true);
  }

  closeRuleModal(): void {
    this.isRuleModalOpen.set(false);
  }

  onDraftTypeChanged(draft: ProposedRuleDraft, ruleType: 'iban' | 'keyword'): void {
    draft.ruleType = ruleType;
    if (ruleType === 'iban' && draft.iban) {
      draft.pattern = draft.iban;
      draft.isRegex = false;
    } else {
      draft.pattern = draft.sampleLabel;
    }
  }

  draftProjectMatchCount(draft: ProposedRuleDraft): number {
    const pattern = draft.pattern.trim();
    if (!pattern) return 0;

    if (draft.ruleType === 'iban') {
      const norm = normalizeIban(pattern);
      return this.state
        .activeTransactions()
        .filter((tx) => normalizeIban(tx.counterpartyIban) === norm).length;
    }

    return this.state
      .activeTransactions()
      .filter((tx) => this.engine.matchesKeywordRule(tx, { pattern, isRegex: draft.isRegex }))
      .length;
  }

  singleKeywordMatchStats(): {
    totalMatches: number;
    selectedMatches: number;
    invalidRegex: boolean;
  } {
    const pattern = this.singleKwPattern.trim();
    if (!pattern) {
      return { totalMatches: 0, selectedMatches: 0, invalidRegex: false };
    }

    if (this.singleKwIsRegex) {
      try {
        new RegExp(pattern, 'i');
      } catch {
        return { totalMatches: 0, selectedMatches: 0, invalidRegex: true };
      }
    }

    const rule = { pattern, isRegex: this.singleKwIsRegex };
    const totalMatches = this.state
      .activeTransactions()
      .filter((tx) => this.engine.matchesKeywordRule(tx, rule)).length;
    const selectedMatches = this.modalSourceTransactions().filter((tx) =>
      this.engine.matchesKeywordRule(tx, rule),
    ).length;

    return { totalMatches, selectedMatches, invalidRegex: false };
  }

  modalActionRuleCount(): number {
    if (this.ruleBuilderMode() === 'single_keyword') {
      return this.singleKwPattern.trim() ? 1 : 0;
    }
    return this.ruleDrafts().filter((d) => d.enabled && d.pattern.trim()).length;
  }

  canSubmitRuleModal(): boolean {
    if (this.ruleTargetAction() === 'categorize' && !this.modalCategoryId) return false;

    if (this.ruleBuilderMode() === 'single_keyword') {
      const stats = this.singleKeywordMatchStats();
      return Boolean(this.singleKwPattern.trim()) && !stats.invalidRegex && stats.totalMatches > 0;
    }

    const enabled = this.ruleDrafts().filter((d) => d.enabled && d.pattern.trim());
    return enabled.length > 0;
  }

  async submitRuleModal(): Promise<void> {
    if (!this.canSubmitRuleModal()) return;

    const entries: BatchRuleEntry[] = [];

    if (this.ruleBuilderMode() === 'single_keyword') {
      const pattern = this.singleKwPattern.trim();
      if (this.singleKwIsRegex) {
        try {
          new RegExp(pattern, 'i');
        } catch {
          this.toast.error('Regex invalide', 'Veuillez vérifier votre expression régulière.');
          return;
        }
      }
      entries.push({
        ruleType: 'keyword',
        pattern,
        isRegex: this.singleKwIsRegex,
        merchant: this.singleKwMerchant.trim() || pattern,
        categoryId: this.modalCategoryId,
      });
    } else {
      for (const draft of this.ruleDrafts()) {
        if (!draft.enabled || !draft.pattern.trim()) continue;
        if (draft.ruleType === 'keyword' && draft.isRegex) {
          try {
            new RegExp(draft.pattern.trim(), 'i');
          } catch {
            this.toast.error(
              'Regex invalide',
              `Le motif « ${draft.pattern.trim()} » n’est pas une expression régulière valide.`,
            );
            return;
          }
        }
        entries.push({
          ruleType: draft.ruleType,
          pattern: draft.pattern.trim(),
          isRegex: draft.ruleType === 'keyword' ? draft.isRegex : false,
          merchant: draft.merchant.trim() || draft.pattern.trim(),
          categoryId: this.modalCategoryId,
        });
      }
    }

    if (entries.length === 0) return;

    let ok: boolean;
    if (this.ruleTargetAction() === 'ignore') {
      const ignoreRules: Omit<IgnoredTransferRule, 'id'>[] = entries.map((entry) =>
        entry.ruleType === 'iban'
          ? {
              label: entry.merchant || entry.pattern,
              destination: normalizeIban(entry.pattern),
              bidirectional: true,
              enabled: true,
            }
          : {
              label: entry.merchant || entry.pattern,
              keyword: entry.pattern,
              isRegex: Boolean(entry.isRegex),
              enabled: true,
            },
      );
      ok = await this.state.addIgnoredTransferRulesBatch(ignoreRules);
    } else {
      const clearOverrideIds = this.clearManualOverridesOnSave
        ? this.modalSourceTransactions()
            .filter((tx) => Boolean(tx.manualOverride))
            .map((tx) => tx.id)
        : undefined;

      ok = await this.state.addRulesBatchAndRecategorize(entries, {
        clearManualOverrideIds: clearOverrideIds,
      });
    }

    if (ok) {
      const processedIds = new Set(this.modalSourceTransactions().map((tx) => tx.id));
      this.selectedIds.update((curr) => {
        const next = new Set(curr);
        for (const id of processedIds) next.delete(id);
        return next;
      });
      this.closeRuleModal();
    }
  }

  private matchesSearch(tx: Transaction, normQuery: string): boolean {
    const fileTag = this.state.getTransactionFileTag(tx);
    const ibanGroup = this.state.getIbanGroupForIban(tx.counterpartyIban);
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

  private parseOptionalNumber(val: string | number | null): number | null {
    if (val === null || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
}
