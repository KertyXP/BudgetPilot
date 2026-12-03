import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { TransactionDetailModalComponent } from '../../shared/components/transaction-detail-modal.component';
import {
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
  getCategoryAndDescendantIds,
} from '../../models';

@Component({
  selector: 'app-transactions',
  standalone: true,
  imports: [CurrencyPipe, FormsModule, TransactionDetailModalComponent],
  template: `
    <div class="space-y-5">
      <div class="flex flex-col gap-2 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Transactions</h1>
          <p class="text-sm text-slate-500 dark:text-slate-400">
            {{ filteredTransactions().length }} résultat(s) sur
            {{ baseTransactions().length }}
            opération(s)
            @if (ignoredFilter() === 'exclude' && state.ignoredCount() > 0) {
              <span> · {{ state.ignoredCount() }} transfert(s) ignoré(s) masqué(s)</span>
            } @else if (ignoredFilter() === 'only') {
              <span class="font-medium text-indigo-600 dark:text-indigo-400">
                · Transferts ignorés uniquement
              </span>
            }
            @if (dateFrom() || dateTo()) {
              <span>
                · Période {{ dateFrom() || '…' }} → {{ dateTo() || '…' }}
              </span>
            }
          </p>
        </div>

        <div class="flex flex-wrap gap-3 text-xs font-semibold tabular-nums">
          <span class="rounded-lg bg-emerald-50 px-2.5 py-1 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300">
            +{{ summary().inflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
          </span>
          <span class="rounded-lg bg-rose-50 px-2.5 py-1 text-rose-700 dark:bg-rose-950/60 dark:text-rose-300">
            -{{ summary().outflows | currency: 'EUR' : 'symbol' : '1.2-2' }}
          </span>
          <span class="rounded-lg bg-slate-100 px-2.5 py-1 text-slate-800 dark:bg-slate-800 dark:text-slate-200">
            Net : {{ summary().net | currency: 'EUR' : 'symbol' : '1.2-2' }}
          </span>
        </div>
      </div>

      <!-- Répartition par compte / tag (vérification de la fusion multi-CSV) -->
      @if (accountSummaryPills().length > 0) {
        <div class="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            (click)="selectedAccountIban.set('all'); pageSize.set(50)"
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
              (click)="selectedAccountIban.set(selectedAccountIban() === acc.key ? 'all' : acc.key); pageSize.set(50)"
              class="inline-flex items-center gap-1.5 rounded-full px-3 py-1 font-medium transition"
              [style.background-color]="
                selectedAccountIban() === acc.key
                  ? acc.color
                  : acc.color + '1a'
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

      <!-- Barre de filtres -->
      <div
        class="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-2 lg:grid-cols-6"
      >
        <div class="sm:col-span-2">
          <label class="mb-1 block text-[11px] font-medium text-slate-500">Recherche texte</label>
          <input
            type="search"
            [ngModel]="searchText()"
            (ngModelChange)="searchText.set($event); pageSize.set(50)"
            placeholder="Commerçant, libellé, IBAN, séquence…"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>

        <div>
          <label class="mb-1 block text-[11px] font-medium text-slate-500">Catégorie</label>
          <select
            [ngModel]="selectedCategory()"
            (ngModelChange)="selectedCategory.set($event); pageSize.set(50)"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          >
            <option value="all">Toutes les catégories</option>
            <option [value]="UNCATEGORIZED_ID">Non catégorisées</option>
            @for (opt of state.flatCategoryOptions(); track opt.category.id) {
              <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
            }
          </select>
        </div>

        @if (state.fileTags().length > 0) {
          <div>
            <label class="mb-1 block text-[11px] font-medium text-slate-500">Tag fichier / compte</label>
            <select
              [ngModel]="selectedFileTag()"
              (ngModelChange)="selectedFileTag.set($event); pageSize.set(50)"
              class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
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
          <label class="mb-1 block text-[11px] font-medium text-slate-500">Montant min (€)</label>
          <input
            type="number"
            step="0.01"
            [ngModel]="minAmount()"
            (ngModelChange)="minAmount.set($event)"
            placeholder="Ex : -500"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>

        <div>
          <label class="mb-1 block text-[11px] font-medium text-slate-500">Montant max (€)</label>
          <input
            type="number"
            step="0.01"
            [ngModel]="maxAmount()"
            (ngModelChange)="maxAmount.set($event)"
            placeholder="Ex : 0"
            class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
          />
        </div>

        <div class="flex flex-col justify-end gap-1.5">
          <label class="inline-flex cursor-pointer items-center gap-2 text-xs text-slate-700 dark:text-slate-300">
            <input
              type="checkbox"
              [ngModel]="onlyUncategorized()"
              (ngModelChange)="onlyUncategorized.set($event); pageSize.set(50)"
              class="h-3.5 w-3.5 rounded border-slate-300 text-indigo-600"
            />
            Non catégorisées uniquement
          </label>
          @if (state.ignoredCount() > 0) {
            <div>
              <label class="mb-1 block text-[11px] font-medium text-slate-500">Transferts ignorés</label>
              <select
                [ngModel]="ignoredFilter()"
                (ngModelChange)="ignoredFilter.set($event); pageSize.set(50)"
                aria-label="Filtre transferts ignorés"
                class="w-full rounded-xl border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              >
                <option value="exclude">Masquer ({{ state.ignoredCount() }})</option>
                <option value="include">Tout afficher</option>
                <option value="only">Ignorés uniquement ({{ state.ignoredCount() }})</option>
              </select>
            </div>
          }
          <button
            type="button"
            (click)="resetFilters()"
            class="text-left text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
          >
            Réinitialiser les filtres
          </button>
        </div>
      </div>

      <!-- Liste des transactions -->
      @if (filteredTransactions().length === 0) {
        <div
          class="rounded-2xl border border-slate-200 bg-white p-10 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
        >
          Aucune transaction ne correspond à vos filtres.
        </div>
      } @else {
        <div
          class="overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          <div class="divide-y divide-slate-100 dark:divide-slate-800">
            @for (tx of visibleTransactions(); track tx.id) {
              <div
                class="p-4 transition hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                [class.opacity-60]="tx.ignoredTransfer"
              >
                <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                  <!-- Infos principales -->
                  <div class="min-w-0 flex-1 space-y-1">
                    <div class="flex flex-wrap items-center gap-2">
                      <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
                        {{ tx.date }}
                      </span>
                      <span class="truncate text-sm font-semibold text-slate-900 dark:text-white">
                        {{ tx.merchantName || tx.counterpartyName }}
                      </span>
                      @if (state.getIbanGroupForIban(tx.counterpartyIban); as ibanGroup) {
                        <button
                          type="button"
                          (click)="searchText.set(ibanGroup.name); pageSize.set(50)"
                          [title]="'Groupe IBAN (' + ibanGroup.ibans.length + ' IBAN) — cliquer pour filtrer'"
                          class="inline-flex items-center gap-1 rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-teal-200/80 transition hover:bg-teal-100 dark:bg-teal-950/70 dark:text-teal-300 dark:ring-teal-800/80"
                        >
                          {{ ibanGroup.name }} · {{ ibanGroup.ibans.length }} IBAN
                        </button>
                      }
                      @if (state.getTransactionFileTag(tx); as fileTag) {
                        <span
                          class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[10px] font-semibold"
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
                          Forcé manuellement
                        </span>
                      }
                    </div>

                    <p class="line-clamp-2 text-xs text-slate-500 dark:text-slate-400">
                      {{ tx.details }}
                    </p>

                    <div class="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-slate-400">
                      @if (tx.accountIban) {
                        <span class="font-mono">Compte : {{ tx.accountIban }}</span>
                      }
                      @if (tx.counterpartyIban) {
                        <span class="font-mono">Contrepartie : {{ tx.counterpartyIban }}</span>
                      }
                      @if (tx.sequenceNumber) {
                        <span class="font-mono">Séq. {{ tx.sequenceNumber }}</span>
                      }
                      @if (tx.counterpartyIban && !tx.ignoredTransfer) {
                        <button
                          type="button"
                          (click)="ignoreTransactionTransfer(tx)"
                          [disabled]="state.isSaving()"
                          class="font-medium text-slate-500 underline-offset-2 hover:text-indigo-600 hover:underline dark:hover:text-indigo-400"
                        >
                          Ignorer ce transfert
                        </button>
                      }
                    </div>
                  </div>

                  <!-- Catégorie & Montant -->
                  <div class="flex flex-wrap items-center justify-between gap-3 sm:justify-end">
                    <div class="flex items-center gap-2">
                      <select
                        [ngModel]="tx.categoryId || UNCATEGORIZED_ID"
                        (ngModelChange)="onCategoryOverride(tx, $event)"
                        [disabled]="state.isSaving()"
                        aria-label="Forcer la catégorie"
                        class="max-w-[220px] rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-800 dark:text-slate-100"
                        [style.border-left-width.px]="4"
                        [style.border-left-color]="categoryColor(tx.categoryId)"
                      >
                        <option [value]="UNCATEGORIZED_ID">Non catégorisé (auto)</option>
                        @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                          <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                        }
                      </select>

                      @if (tx.manualOverride) {
                        <button
                          type="button"
                          (click)="resetManualOverride(tx)"
                          [disabled]="state.isSaving()"
                          title="Réappliquer les règles automatiques"
                          class="rounded-lg border border-slate-200 px-2 py-1 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Auto
                        </button>
                      }

                      <button
                        type="button"
                        (click)="detailTransaction.set(tx)"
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
                          <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                        </svg>
                        <span class="hidden sm:inline">Détails</span>
                      </button>
                    </div>

                    <p
                      class="min-w-[96px] text-right text-sm font-bold tabular-nums"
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
            <div class="border-t border-slate-100 bg-slate-50 p-3 text-center dark:border-slate-800 dark:bg-slate-800/50">
              <button
                type="button"
                (click)="showMore()"
                class="rounded-xl bg-white px-4 py-2 text-xs font-semibold text-indigo-600 shadow-xs ring-1 ring-slate-200 hover:bg-slate-50 dark:bg-slate-900 dark:text-indigo-400 dark:ring-slate-700"
              >
                Afficher plus ({{ filteredTransactions().length - pageSize() }} restantes)
              </button>
            </div>
          }
        </div>
      }

      <app-transaction-detail-modal
        [transaction]="detailTransaction()"
        (closed)="detailTransaction.set(null)"
      />
    </div>
  `,
})
export class TransactionsComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly route = inject(ActivatedRoute);
  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;

  readonly detailTransaction = signal<Transaction | null>(null);

  readonly searchText = signal('');
  readonly selectedCategory = signal<string>('all');
  readonly selectedFileTag = signal<string>('all');
  readonly selectedAccountIban = signal<string>('all');
  readonly onlyUncategorized = signal<boolean>(false);
  readonly ignoredFilter = signal<'exclude' | 'include' | 'only'>('exclude');
  readonly dateFrom = signal<string | null>(null);
  readonly dateTo = signal<string | null>(null);
  readonly minAmount = signal<string | number | null>(null);
  readonly maxAmount = signal<string | number | null>(null);
  readonly pageSize = signal<number>(50);

  ngOnInit(): void {
    const params = this.route.snapshot.queryParamMap;
    const categoryParam = params.get('category');
    if (categoryParam) {
      this.selectedCategory.set(categoryParam);
    }
    const ignoredParam = params.get('ignored');
    if (ignoredParam === 'only') {
      this.ignoredFilter.set('only');
    } else if (ignoredParam === '1' || ignoredParam === 'true' || ignoredParam === 'include') {
      this.ignoredFilter.set('include');
    }
    const fromParam = params.get('from');
    if (fromParam) {
      this.dateFrom.set(fromParam);
    }
    const toParam = params.get('to');
    if (toParam) {
      this.dateTo.set(toParam);
    }
  }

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

  readonly filteredTransactions = computed<Transaction[]>(() => {
    const query = this.searchText().trim().toLowerCase();
    const cat = this.selectedCategory();
    const fileTagFilter = this.selectedFileTag();
    const accountFilter = this.selectedAccountIban();
    const onlyUncat = this.onlyUncategorized();
    const from = this.dateFrom();
    const to = this.dateTo();
    const min = this.parseOptionalNumber(this.minAmount());
    const max = this.parseOptionalNumber(this.maxAmount());
    const categories = this.state.rules().categories;
    const validIds = new Set(categories.map((c) => c.id));
    const allowedCategoryIds =
      cat !== 'all' && cat !== UNCATEGORIZED_ID
        ? getCategoryAndDescendantIds(cat, categories)
        : null;

    return this.baseTransactions()
      .filter((tx) => {
        if (from && tx.date < from) return false;
        if (to && tx.date > to) return false;

        if (accountFilter !== 'all') {
          const txAccKey = tx.accountIban?.trim() || '__missing__';
          if (txAccKey !== accountFilter) return false;
        }

        const effectiveCat =
          tx.categoryId && validIds.has(tx.categoryId) ? tx.categoryId : UNCATEGORIZED_ID;

        if (onlyUncat && (effectiveCat !== UNCATEGORIZED_ID || tx.ignoredTransfer)) {
          return false;
        }

        if (cat === UNCATEGORIZED_ID && effectiveCat !== UNCATEGORIZED_ID) {
          return false;
        }

        if (allowedCategoryIds && !allowedCategoryIds.has(effectiveCat)) {
          return false;
        }

        const txFileTag = this.state.getTransactionFileTag(tx);
        if (fileTagFilter === 'untagged' && txFileTag) {
          return false;
        }
        if (fileTagFilter !== 'all' && fileTagFilter !== 'untagged' && txFileTag?.id !== fileTagFilter) {
          return false;
        }

        if (min !== null && tx.amount < min) return false;
        if (max !== null && tx.amount > max) return false;

        if (query) {
          const ibanGroup = this.state.getIbanGroupForIban(tx.counterpartyIban);
          const hay = [
            tx.merchantName ?? '',
            ibanGroup?.name ?? '',
            tx.counterpartyName ?? '',
            tx.details ?? '',
            tx.accountIban ?? '',
            tx.counterpartyIban ?? '',
            tx.sequenceNumber ?? '',
            txFileTag?.name ?? '',
            tx.date,
          ]
            .join(' ')
            .toLowerCase();
          if (!hay.includes(query)) return false;
        }

        return true;
      })
      .sort(compareTransactionsByDateDesc);
  });

  readonly visibleTransactions = computed(() =>
    this.filteredTransactions().slice(0, this.pageSize()),
  );

  readonly summary = computed(() => {
    let inflows = 0;
    let outflows = 0;
    for (const tx of this.filteredTransactions()) {
      if (tx.amount >= 0) inflows += tx.amount;
      else outflows += Math.abs(tx.amount);
    }
    return { inflows, outflows, net: inflows - outflows };
  });

  categoryColor(categoryId?: string): string {
    if (!categoryId || categoryId === UNCATEGORIZED_ID) return '#f59e0b';
    return this.state.getCategoryColor(categoryId, '#94a3b8');
  }

  async onCategoryOverride(tx: Transaction, categoryId: string): Promise<void> {
    if (categoryId === UNCATEGORIZED_ID) {
      await this.state.setManualCategoryOverride(tx.id, null);
    } else {
      await this.state.setManualCategoryOverride(tx.id, categoryId);
    }
  }

  async resetManualOverride(tx: Transaction): Promise<void> {
    await this.state.setManualCategoryOverride(tx.id, null);
  }

  async ignoreTransactionTransfer(tx: Transaction): Promise<void> {
    if (!tx.counterpartyIban) return;
    const source = tx.amount < 0 ? tx.accountIban : tx.counterpartyIban;
    const destination = tx.amount < 0 ? tx.counterpartyIban : tx.accountIban;
    const label = tx.merchantName || tx.counterpartyName || tx.counterpartyIban;

    const desc =
      source && destination
        ? `${source} ↔ ${destination}`
        : `${tx.counterpartyIban}`;
    if (!window.confirm(`Ignorer tous les transferts bidirectionnels pour ${desc} (${label}) ?`)) {
      return;
    }

    await this.state.addIgnoredTransferRule({
      label,
      source,
      destination,
      bidirectional: true,
    });
  }

  showMore(): void {
    this.pageSize.update((n) => n + 50);
  }

  resetFilters(): void {
    this.searchText.set('');
    this.selectedCategory.set('all');
    this.selectedFileTag.set('all');
    this.selectedAccountIban.set('all');
    this.onlyUncategorized.set(false);
    this.ignoredFilter.set('exclude');
    this.dateFrom.set(null);
    this.dateTo.set(null);
    this.minAmount.set(null);
    this.maxAmount.set(null);
    this.pageSize.set(50);
  }

  private parseOptionalNumber(val: string | number | null): number | null {
    if (val === null || val === '') return null;
    const n = Number(val);
    return Number.isFinite(n) ? n : null;
  }
}
