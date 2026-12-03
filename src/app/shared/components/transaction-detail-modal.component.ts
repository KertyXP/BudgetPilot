import { Component, HostListener, computed, inject, input, output } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  normalizeIban,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import {
  Transaction,
  UNCATEGORIZED_ID,
  formatIsoDateFr,
  parseTransactionPreview,
} from '../../models';

@Component({
  selector: 'app-transaction-detail-modal',
  standalone: true,
  imports: [CurrencyPipe, FormsModule],
  template: `
    @if (liveTransaction(); as tx) {
      @let preview = getPreview(tx);
      @let fileTag = state.getTransactionFileTag(tx);
      @let ibanGroup = state.getIbanGroupForIban(tx.counterpartyIban);
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        (click)="closed.emit()"
      >
        <div
          class="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-3xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          (click)="$event.stopPropagation()"
        >
          <!-- En-tête -->
          <div
            class="flex items-start justify-between gap-4 border-b border-slate-100 px-6 py-4 dark:border-slate-800"
          >
            <div class="min-w-0">
              <div class="flex flex-wrap items-center gap-2">
                <span class="font-mono text-xs font-medium text-slate-500 dark:text-slate-400">
                  {{ formatDate(tx.date) }}
                </span>
                @if (preview.channel) {
                  <span
                    class="rounded-md bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                  >
                    {{ preview.channel }}
                  </span>
                }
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
                @if (ibanGroup) {
                  <span
                    class="rounded-full bg-teal-50 px-2 py-0.5 text-[10px] font-semibold text-teal-700 ring-1 ring-teal-200/80 dark:bg-teal-950/70 dark:text-teal-300 dark:ring-teal-800/80"
                  >
                    Groupe : {{ ibanGroup.name }} ({{ ibanGroup.ibans.length }} IBAN)
                  </span>
                }
                @if (tx.manualOverride) {
                  <span
                    class="rounded-full bg-indigo-100 px-2 py-0.5 text-[10px] font-semibold text-indigo-700 dark:bg-indigo-950 dark:text-indigo-300"
                  >
                    Forcé manuellement
                  </span>
                }
                @if (tx.ignoredTransfer) {
                  <span
                    class="rounded-full bg-slate-200 px-2 py-0.5 text-[10px] font-semibold text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                  >
                    Transfert ignoré
                  </span>
                }
              </div>

              <h2 class="mt-1 truncate text-lg font-bold text-slate-900 dark:text-white">
                {{ tx.merchantName || tx.counterpartyName || 'Opération sans nom' }}
              </h2>
            </div>

            <div class="flex shrink-0 items-center gap-3">
              <p
                class="text-xl font-bold tabular-nums"
                [class]="
                  tx.amount >= 0
                    ? 'text-emerald-600 dark:text-emerald-400'
                    : 'text-rose-600 dark:text-rose-400'
                "
              >
                {{ tx.amount | currency: tx.currency : 'symbol' : '1.2-2' }}
              </p>
              <button
                type="button"
                (click)="closed.emit()"
                aria-label="Fermer"
                class="rounded-xl p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              >
                <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                  <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                </svg>
              </button>
            </div>
          </div>

          <!-- Corps scrollable avec toutes les informations -->
          <div class="flex-1 space-y-5 overflow-y-auto px-6 py-5 text-xs">
            <!-- Catégorie & Source de catégorisation -->
            <div
              class="rounded-2xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-800/40"
            >
              <div class="flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                    Catégorie
                  </p>
                  <p class="mt-0.5 text-xs font-medium text-slate-600 dark:text-slate-300">
                    {{ categorizationSource(tx) }}
                  </p>
                </div>

                <div class="flex items-center gap-2">
                  <select
                    [ngModel]="tx.categoryId || UNCATEGORIZED_ID"
                    (ngModelChange)="onCategoryChange(tx, $event)"
                    [disabled]="state.isSaving()"
                    aria-label="Catégorie de la transaction"
                    class="max-w-[240px] rounded-xl border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-800 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-slate-100"
                    [style.border-left-width.px]="4"
                    [style.border-left-color]="categoryColor(tx.categoryId)"
                  >
                    <option [value]="UNCATEGORIZED_ID">Sans catégorie (auto)</option>
                    @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                      <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                    }
                  </select>

                  @if (tx.manualOverride) {
                    <button
                      type="button"
                      (click)="onCategoryChange(tx, UNCATEGORIZED_ID)"
                      [disabled]="state.isSaving()"
                      title="Réappliquer les règles automatiques"
                      class="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Auto
                    </button>
                  }
                </div>
              </div>
            </div>

            <!-- Contrepartie & Comptes -->
            <div class="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Commerçant résolu
                </p>
                <p class="mt-1 font-semibold text-slate-900 dark:text-white">
                  {{ tx.merchantName || '—' }}
                </p>
              </div>

              <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                  Contrepartie (extrait bancaire)
                </p>
                <p class="mt-1 break-words font-medium text-slate-900 dark:text-white">
                  {{ tx.counterpartyName || '—' }}
                </p>
              </div>

              <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    IBAN contrepartie
                  </p>
                  @if (tx.counterpartyIban) {
                    <button
                      type="button"
                      (click)="copyText(normalizeIban(tx.counterpartyIban), 'IBAN contrepartie')"
                      class="text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Copier
                    </button>
                  }
                </div>
                <p class="mt-1 font-mono text-slate-800 dark:text-slate-200">
                  {{ tx.counterpartyIban ? formatIban(tx.counterpartyIban) : '—' }}
                </p>
              </div>

              <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Compte propre
                  </p>
                  @if (tx.accountIban) {
                    <button
                      type="button"
                      (click)="copyText(normalizeIban(tx.accountIban), 'IBAN compte')"
                      class="text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Copier
                    </button>
                  }
                </div>
                <p class="mt-1 font-mono text-slate-800 dark:text-slate-200">
                  {{ tx.accountIban ? formatIban(tx.accountIban) : '—' }}
                </p>
              </div>
            </div>

            <!-- Communication & Libellé complet -->
            <div class="space-y-3">
              @if (tx.communication || preview.communication) {
                <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Communication
                  </p>
                  <p class="mt-1 whitespace-pre-wrap break-words font-medium text-slate-900 dark:text-white">
                    {{ tx.communication || preview.communication }}
                  </p>
                </div>
              }

              <div class="rounded-2xl border border-slate-200/80 p-3 dark:border-slate-800">
                <div class="flex items-center justify-between gap-2">
                  <p class="text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                    Détails complets de l’opération
                  </p>
                  @if (tx.details) {
                    <button
                      type="button"
                      (click)="copyText(tx.details, 'Libellé')"
                      class="text-[10px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Copier
                    </button>
                  }
                </div>
                <p
                  class="mt-1.5 whitespace-pre-wrap break-words rounded-xl bg-slate-50 p-2.5 font-mono text-[11px] leading-relaxed text-slate-700 dark:bg-slate-950 dark:text-slate-300"
                >
                  {{ tx.details || '—' }}
                </p>
              </div>
            </div>

            <!-- Métadonnées techniques -->
            <div class="rounded-2xl border border-slate-200/80 p-3.5 dark:border-slate-800">
              <p class="mb-2.5 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                Métadonnées techniques
              </p>
              <dl class="grid grid-cols-1 gap-x-4 gap-y-2 sm:grid-cols-2">
                <div>
                  <dt class="text-[10px] text-slate-400">Date d’exécution</dt>
                  <dd class="font-mono text-slate-700 dark:text-slate-200">
                    {{ tx.date }} ({{ formatDate(tx.date) }})
                  </dd>
                </div>
                <div>
                  <dt class="text-[10px] text-slate-400">Devise</dt>
                  <dd class="font-mono text-slate-700 dark:text-slate-200">{{ tx.currency }}</dd>
                </div>
                <div>
                  <dt class="text-[10px] text-slate-400">Numéro de séquence</dt>
                  <dd class="font-mono text-slate-700 dark:text-slate-200">
                    {{ tx.sequenceNumber || '—' }}
                  </dd>
                </div>
                <div>
                  <dt class="text-[10px] text-slate-400">Fichier source (Drive ID)</dt>
                  <dd class="break-all font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {{ tx.sourceFileId || '—' }}
                  </dd>
                </div>
                <div class="sm:col-span-2">
                  <dt class="text-[10px] text-slate-400">Identifiant interne</dt>
                  <dd class="break-all font-mono text-[11px] text-slate-600 dark:text-slate-300">
                    {{ tx.id }}
                  </dd>
                </div>
              </dl>
            </div>
          </div>

          <!-- Pied de modale -->
          <div
            class="flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 bg-slate-50 px-6 py-3.5 dark:border-slate-800 dark:bg-slate-800/50"
          >
            <div class="flex flex-wrap items-center gap-2">
              @if (showRuleAction()) {
                <button
                  type="button"
                  (click)="createRuleRequested.emit(tx)"
                  class="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 dark:border-indigo-900 dark:bg-indigo-950/70 dark:text-indigo-300"
                >
                  + Créer une règle
                </button>
              }
              @if (showGroupAction() && tx.counterpartyIban) {
                <button
                  type="button"
                  (click)="groupIbanRequested.emit(tx)"
                  class="rounded-xl border border-teal-200 bg-teal-50 px-3 py-1.5 text-xs font-semibold text-teal-700 transition hover:bg-teal-100 dark:border-teal-900 dark:bg-teal-950/70 dark:text-teal-300"
                >
                  Grouper IBAN
                </button>
              }
            </div>

            <button
              type="button"
              (click)="closed.emit()"
              class="rounded-xl bg-slate-900 px-4 py-1.5 text-xs font-semibold text-white transition hover:bg-slate-700 dark:bg-white dark:text-slate-900 dark:hover:bg-slate-200"
            >
              Fermer
            </button>
          </div>
        </div>
      </div>
    }
  `,
})
export class TransactionDetailModalComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  readonly transaction = input<Transaction | null>(null);
  readonly showRuleAction = input<boolean>(false);
  readonly showGroupAction = input<boolean>(false);

  readonly closed = output<void>();
  readonly createRuleRequested = output<Transaction>();
  readonly groupIbanRequested = output<Transaction>();

  readonly UNCATEGORIZED_ID = UNCATEGORIZED_ID;
  readonly normalizeIban = normalizeIban;

  /** Retourne toujours la version la plus fraîche de la transaction dans le state (ex. après changement de catégorie) */
  readonly liveTransaction = computed<Transaction | null>(() => {
    const inputTx = this.transaction();
    if (!inputTx) return null;
    return this.state.transactions().find((t) => t.id === inputTx.id) ?? inputTx;
  });

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.transaction()) {
      this.closed.emit();
    }
  }

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  formatIban(iban: string): string {
    const norm = normalizeIban(iban);
    return norm.replace(/(.{4})(?=.)/g, '$1 ');
  }

  getPreview(tx: Transaction) {
    return parseTransactionPreview(tx);
  }

  categoryColor(categoryId?: string): string {
    if (!categoryId || categoryId === UNCATEGORIZED_ID) return '#f59e0b';
    return this.state.getCategoryColor(categoryId, '#94a3b8');
  }

  categorizationSource(tx: Transaction): string {
    if (tx.manualOverride) {
      return 'Catégorie forcée manuellement sur cette opération';
    }

    const rules = this.state.rules();
    const normIban = normalizeIban(tx.counterpartyIban);
    if (normIban) {
      for (const [k, v] of Object.entries(rules.ibanRules)) {
        if (normalizeIban(k) === normIban && this.state.categoryMap().has(v.categoryId)) {
          return `Règle IBAN (${this.formatIban(normIban)})`;
        }
      }

      const grp = this.state.getIbanGroupForIban(normIban);
      if (grp) {
        for (const sibling of grp.ibans) {
          const normSibling = normalizeIban(sibling);
          if (!normSibling || normSibling === normIban) continue;
          for (const [k, v] of Object.entries(rules.ibanRules)) {
            if (normalizeIban(k) === normSibling && this.state.categoryMap().has(v.categoryId)) {
              return `Héritée via le groupe d’IBAN « ${grp.name} »`;
            }
          }
        }
      }
    }

    for (const kw of rules.keywordRules) {
      if (
        kw.pattern &&
        this.state.categoryMap().has(kw.categoryId) &&
        this.engine.matchesKeywordRule(tx, kw)
      ) {
        return `Règle ${kw.isRegex ? 'Regex' : 'mot-clé'} « ${kw.pattern} »`;
      }
    }

    return 'Non catégorisée';
  }

  async onCategoryChange(tx: Transaction, categoryId: string): Promise<void> {
    if (categoryId === UNCATEGORIZED_ID) {
      await this.state.setManualCategoryOverride(tx.id, null);
    } else {
      await this.state.setManualCategoryOverride(tx.id, categoryId);
    }
  }

  async copyText(value: string, label: string): Promise<void> {
    if (!value) return;
    try {
      await navigator.clipboard.writeText(value);
      this.toast.info('Copié', `${label} copié dans le presse-papiers.`);
    } catch {
      this.toast.error('Copie impossible', 'Votre navigateur a bloqué l’accès au presse-papiers.');
    }
  }
}
