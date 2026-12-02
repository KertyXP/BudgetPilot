import { Component, computed, inject, signal } from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  ParetoGroup,
} from '../../core/services/categorization-engine.service';
import {
  FileTag,
  Transaction,
  TransactionPreviewInfo,
  compareTransactionsByDateDesc,
  formatIsoDateFr,
  parseTransactionPreview,
} from '../../models';

interface GroupDraftForm {
  ruleType: 'iban' | 'keyword';
  pattern: string;
  isRegex: boolean;
  merchant: string;
  categoryId: string;
}

@Component({
  selector: 'app-pareto',
  standalone: true,
  imports: [CurrencyPipe, DecimalPipe, FormsModule, RouterLink],
  template: `
    <div class="space-y-6">
      <!-- En-tête & Progression Pareto -->
      <div
        class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
      >
        <div class="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <div class="flex flex-wrap items-center gap-2">
              <h1 class="text-2xl font-bold text-slate-900 dark:text-white">
                À catégoriser (Pareto 80/20)
              </h1>
              @if (state.uncategorizedCount() > 0) {
                <span
                  class="rounded-full bg-amber-100 px-2.5 py-0.5 text-xs font-bold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                >
                  {{ state.uncategorizedCount() }} restantes
                </span>
              }
              @if (state.ignoredCount() > 0) {
                <a
                  routerLink="/settings"
                  class="rounded-full bg-slate-100 px-2.5 py-0.5 text-xs font-medium text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300"
                >
                  {{ state.ignoredCount() }} transfert(s) ignoré(s)
                </a>
              }
            </div>
            <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
              Les groupes sont triés par montant total absolu décroissant : traitez d’abord les
              plus gros volumes pour catégoriser rapidement 80 % de votre budget.
            </p>
          </div>

          <div class="text-left sm:text-right">
            <p class="text-xs font-medium text-slate-500 dark:text-slate-400">
              Taux de catégorisation global
            </p>
            <p class="text-2xl font-bold text-indigo-600 dark:text-indigo-400">
              {{ state.categorizationRate() | number: '1.0-1' }} %
            </p>
          </div>
        </div>

        <div class="mt-4 h-2.5 w-full overflow-hidden rounded-full bg-slate-100 dark:bg-slate-800">
          <div
            class="h-full rounded-full bg-gradient-to-r from-indigo-500 to-emerald-500 transition-all duration-500"
            [style.width.%]="state.categorizationRate()"
          ></div>
        </div>

        @if (groups().length > 0) {
          <div class="mt-3 flex flex-wrap gap-x-6 gap-y-1 text-xs text-slate-500 dark:text-slate-400">
            <span>
              <strong>{{ groups().length }}</strong> groupe(s) à traiter
            </span>
            <span>
              Volume restant :
              <strong class="text-slate-800 dark:text-slate-200">
                {{ totalRemainingAbs() | currency: 'EUR' : 'symbol' : '1.2-2' }}
              </strong>
            </span>
            @if (top80GroupCount() > 0) {
              <span class="text-indigo-600 dark:text-indigo-400">
                Les <strong>{{ top80GroupCount() }}</strong> premiers groupes représentent ~80 % du
                volume non catégorisé.
              </span>
            }
          </div>
        }
      </div>

      <!-- État vide / 100% catégorisé -->
      @if (groups().length === 0) {
        <div
          class="rounded-3xl border border-emerald-200 bg-white p-12 text-center dark:border-emerald-900/60 dark:bg-slate-900"
        >
          <div
            class="mx-auto flex h-16 w-16 items-center justify-center rounded-2xl bg-emerald-100 text-emerald-600 dark:bg-emerald-950 dark:text-emerald-400"
          >
            <svg class="h-8 w-8" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
              <path stroke-linecap="round" stroke-linejoin="round" d="M4.5 12.75l6 6 9-13.5" />
            </svg>
          </div>
          <h2 class="mt-4 text-xl font-bold text-slate-900 dark:text-white">
            Toutes vos transactions sont catégorisées !
          </h2>
          <p class="mx-auto mt-1 max-w-md text-sm text-slate-500 dark:text-slate-400">
            Votre budget est entièrement à jour. Vous pouvez consulter vos analyses ou importer de
            nouveaux extraits CSV.
          </p>
          <div class="mt-6 flex flex-wrap justify-center gap-3">
            <a
              routerLink="/dashboard"
              class="rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white hover:bg-indigo-500"
            >
              Ouvrir le tableau de bord
            </a>
            <a
              routerLink="/import"
              class="rounded-xl border border-slate-200 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              Importer un CSV
            </a>
          </div>
        </div>
      } @else {
        <!-- Liste des groupes Pareto -->
        <div class="space-y-4">
          @for (group of groups(); track group.key; let idx = $index) {
            @let draft = getDraft(group);
            <article
              class="rounded-2xl border border-slate-200 bg-white p-5 shadow-xs transition hover:border-indigo-300 dark:border-slate-800 dark:bg-slate-900 dark:hover:border-indigo-800"
            >
              <!-- En-tête du groupe -->
              <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                <div class="min-w-0 space-y-1">
                  <div class="flex flex-wrap items-center gap-2">
                    <span
                      class="inline-flex h-6 min-w-6 items-center justify-center rounded-md bg-slate-100 px-1.5 text-xs font-bold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    >
                      #{{ idx + 1 }}
                    </span>
                    <span
                      class="rounded-full px-2.5 py-0.5 text-[11px] font-semibold"
                      [class]="
                        group.groupType === 'iban'
                          ? 'bg-sky-100 text-sky-800 dark:bg-sky-950 dark:text-sky-300'
                          : 'bg-violet-100 text-violet-800 dark:bg-violet-950 dark:text-violet-300'
                      "
                    >
                      {{ group.groupType === 'iban' ? 'IBAN détecté' : 'Motif / Carte' }}
                    </span>
                    <h2 class="truncate text-base font-bold text-slate-900 dark:text-white">
                      {{ group.displayLabel }}
                    </h2>
                    @if (group.iban) {
                      <code
                        class="rounded bg-slate-100 px-1.5 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {{ group.iban }}
                      </code>
                    }
                    @for (fileTag of getGroupFileTags(group); track fileTag.id) {
                      <span
                        class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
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
                    {{ group.dateRange.min }} au {{ group.dateRange.max }} ·
                    <span class="text-indigo-600 dark:text-indigo-400">
                      {{ group.sharePct | number: '1.1-1' }} % du reste (cumul :
                      {{ group.cumulativeSharePct | number: '1.0-0' }} %)
                    </span>
                  </p>
                </div>

                <div class="flex shrink-0 flex-col items-start gap-2 sm:items-end">
                  <div class="text-left sm:text-right">
                    <p
                      class="text-lg font-bold tabular-nums"
                      [class]="
                        group.totalSignedAmount >= 0
                          ? 'text-emerald-600 dark:text-emerald-400'
                          : 'text-rose-600 dark:text-rose-400'
                      "
                    >
                      {{ group.totalSignedAmount | currency: 'EUR' : 'symbol' : '1.2-2' }}
                    </p>
                    @if (Math.abs(group.totalSignedAmount) !== group.totalAbsAmount) {
                      <p class="text-[11px] text-slate-500 dark:text-slate-400">
                        Volume absolu : {{ group.totalAbsAmount | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </p>
                    }
                  </div>

                  @if (group.iban) {
                    <button
                      type="button"
                      (click)="ignoreGroupTransfer(group)"
                      [disabled]="state.isSaving()"
                      class="rounded-lg border border-slate-200 px-2.5 py-1 text-[11px] font-medium text-slate-600 transition hover:border-slate-300 hover:bg-slate-50 disabled:opacity-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                      title="Ignorer tous les transferts entre votre compte et cet IBAN"
                    >
                      Ignorer ce transfert
                    </button>
                  }
                </div>
              </div>

              <!-- Aperçu lisible des opérations : Prix · Date · Communication · Reste pertinent -->
              @if (group.transactions.length > 0) {
                @let previewRows = getPreviewTransactions(group);
                <div class="mt-3 rounded-xl bg-slate-50 p-3 dark:bg-slate-800/60">
                  <div class="flex items-center justify-between gap-2">
                    <p class="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
                      Aperçu des opérations ({{ group.transactions.length }})
                    </p>
                    @if (group.transactions.length > 5) {
                      <button
                        type="button"
                        (click)="toggleExpandedGroup(group.key)"
                        class="text-[11px] font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        {{
                          isGroupExpanded(group.key)
                            ? 'Réduire'
                            : 'Tout afficher (' + group.transactions.length + ')'
                        }}
                      </button>
                    }
                  </div>

                  <ul class="mt-2 divide-y divide-slate-200/70 dark:divide-slate-700/60">
                    @for (tx of previewRows; track tx.id) {
                      @let info = getPreviewInfo(tx, group.displayLabel);
                      <li
                        class="flex flex-col gap-1 py-1.5 text-xs sm:flex-row sm:items-baseline sm:gap-3"
                        [title]="tx.details"
                      >
                        <!-- Prix & Date -->
                        <div class="flex shrink-0 items-baseline gap-2.5">
                          <span
                            class="min-w-[82px] text-right font-bold tabular-nums"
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
                          @if (state.getTransactionFileTag(tx); as txFileTag) {
                            <span
                              class="inline-flex shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-medium"
                              [style.background-color]="txFileTag.color + '1a'"
                              [style.color]="txFileTag.color"
                            >
                              <span
                                class="h-1.5 w-1.5 rounded-full"
                                [style.background-color]="txFileTag.color"
                              ></span>
                              {{ txFileTag.name }}
                            </span>
                          }
                        </div>

                        <!-- Communication & Reste pertinent -->
                        <div class="flex min-w-0 flex-1 flex-wrap items-baseline gap-x-2 gap-y-0.5">
                          @if (info.communication) {
                            <span class="font-medium text-slate-800 dark:text-slate-100">
                              {{ info.communication }}
                            </span>
                          }
                          @if (info.channel) {
                            <span
                              class="rounded-md bg-slate-200/80 px-1.5 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-700/80 dark:text-slate-300"
                            >
                              {{ info.channel }}
                            </span>
                          }
                          @if (info.extra) {
                            <span class="truncate text-slate-500 dark:text-slate-400">
                              {{ info.extra }}
                            </span>
                          }
                          @if (!info.communication && !info.channel && !info.extra) {
                            <span class="truncate text-slate-500 dark:text-slate-400">
                              {{ tx.counterpartyName || tx.details }}
                            </span>
                          }
                        </div>
                      </li>
                    }
                  </ul>
                </div>
              }

              <!-- Formulaire rapide en ligne -->
              <form
                (ngSubmit)="applyRule(group)"
                class="mt-4 grid grid-cols-1 gap-3 border-t border-slate-100 pt-4 dark:border-slate-800 md:grid-cols-12 md:items-end"
              >
                <!-- Type de règle -->
                <div class="md:col-span-2">
                  <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Type de règle
                  </label>
                  <select
                    [(ngModel)]="draft.ruleType"
                    (ngModelChange)="onRuleTypeChanged(group, $event)"
                    [name]="'type_' + group.key"
                    class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    @if (group.iban) {
                      <option value="iban">Par IBAN</option>
                    }
                    <option value="keyword">Par mot-clé</option>
                  </select>
                </div>

                <!-- Motif / IBAN -->
                <div class="md:col-span-3">
                  <div class="mb-1 flex items-center justify-between">
                    <label class="text-xs font-medium text-slate-600 dark:text-slate-400">
                      {{ draft.ruleType === 'iban' ? 'IBAN cible' : 'Mot-clé / Motif' }}
                    </label>
                    @if (draft.ruleType === 'keyword') {
                      <label class="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-500">
                        <input
                          type="checkbox"
                          [(ngModel)]="draft.isRegex"
                          [name]="'regex_' + group.key"
                          class="rounded border-slate-300 text-indigo-600"
                        />
                        Regex
                      </label>
                    }
                  </div>
                  <input
                    type="text"
                    [(ngModel)]="draft.pattern"
                    [name]="'pattern_' + group.key"
                    [readonly]="draft.ruleType === 'iban'"
                    required
                    class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none read-only:bg-slate-50 dark:border-slate-700 dark:bg-slate-950 dark:text-white dark:read-only:bg-slate-800/60"
                  />
                </div>

                <!-- Nom propre commerçant -->
                <div class="md:col-span-2">
                  <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Commerçant
                  </label>
                  <input
                    type="text"
                    [(ngModel)]="draft.merchant"
                    [name]="'merchant_' + group.key"
                    placeholder="Ex : Delhaize…"
                    required
                    class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  />
                </div>

                <!-- Catégorie (2 niveaux) -->
                <div class="md:col-span-3">
                  <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                    Catégorie
                  </label>
                  <select
                    [(ngModel)]="draft.categoryId"
                    [name]="'cat_' + group.key"
                    required
                    class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                  >
                    <option value="" disabled>Choisir…</option>
                    @for (node of state.categoryTree(); track node.parent.id) {
                      @if (node.children.length > 0) {
                        <optgroup [label]="node.parent.name">
                          @for (child of node.children; track child.id) {
                            <option [value]="child.id">{{ child.name }}</option>
                          }
                          <option [value]="node.parent.id">{{ node.parent.name }} (général)</option>
                        </optgroup>
                      } @else {
                        <option [value]="node.parent.id">{{ node.parent.name }}</option>
                      }
                    }
                  </select>
                </div>

                <!-- Bouton Valider -->
                <div class="md:col-span-2">
                  @let matchCount = draftMatchCount(group, draft);
                  <button
                    type="submit"
                    [disabled]="
                      savingGroupKey() === group.key ||
                      state.isSaving() ||
                      !draft.categoryId ||
                      !draft.pattern.trim() ||
                      matchCount === 0
                    "
                    class="w-full rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white shadow-xs transition hover:bg-indigo-500 disabled:cursor-not-allowed disabled:opacity-50"
                  >
                    @if (savingGroupKey() === group.key) {
                      Enregistrement…
                    } @else {
                      Valider ({{ matchCount }})
                    }
                  </button>
                  @if (draft.ruleType === 'keyword' && draft.pattern.trim() && matchCount === 0) {
                    <p class="mt-1 text-[10px] font-medium text-amber-600 dark:text-amber-400">
                      Aucune transaction ne correspond à ce motif
                    </p>
                  }
                </div>
              </form>
            </article>
          }
        </div>
      }
    </div>
  `,
})
export class ParetoComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  readonly Math = Math;

  readonly groups = this.state.paretoGroups;
  readonly savingGroupKey = signal<string | null>(null);
  readonly expandedGroups = signal<Set<string>>(new Set());

  private readonly drafts = new Map<string, GroupDraftForm>();

  readonly totalRemainingAbs = computed(() =>
    this.groups().reduce((sum, g) => sum + g.totalAbsAmount, 0),
  );

  readonly top80GroupCount = computed(() => {
    const list = this.groups();
    if (list.length === 0) return 0;
    const idx = list.findIndex((g) => g.cumulativeSharePct >= 80);
    return idx === -1 ? list.length : idx + 1;
  });

  formatDate(isoDate: string): string {
    return formatIsoDateFr(isoDate);
  }

  getPreviewInfo(tx: Transaction, groupLabel: string): TransactionPreviewInfo {
    return parseTransactionPreview(tx, groupLabel);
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

  getPreviewTransactions(group: ParetoGroup): Transaction[] {
    const sorted = [...group.transactions].sort(compareTransactionsByDateDesc);
    return this.isGroupExpanded(group.key) ? sorted : sorted.slice(0, 5);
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

  getDraft(group: ParetoGroup): GroupDraftForm {
    let draft = this.drafts.get(group.key);
    if (!draft) {
      draft = {
        ruleType: group.iban ? 'iban' : 'keyword',
        pattern: group.iban ?? group.suggestedPattern,
        isRegex: false,
        merchant: group.suggestedMerchant,
        categoryId: '',
      };
      this.drafts.set(group.key, draft);
    }
    return draft;
  }

  draftMatchCount(group: ParetoGroup, draft: GroupDraftForm): number {
    if (draft.ruleType === 'iban') {
      return group.count;
    }
    const pattern = draft.pattern.trim();
    if (!pattern) return 0;
    return this.state
      .uncategorizedTransactions()
      .filter((tx) => this.engine.matchesKeywordRule(tx, { pattern, isRegex: draft.isRegex }))
      .length;
  }

  onRuleTypeChanged(group: ParetoGroup, ruleType: 'iban' | 'keyword'): void {
    const draft = this.getDraft(group);
    draft.ruleType = ruleType;
    if (ruleType === 'iban' && group.iban) {
      draft.pattern = group.iban;
      draft.isRegex = false;
    } else {
      draft.pattern = group.displayLabel;
    }
  }

  async applyRule(group: ParetoGroup): Promise<void> {
    const draft = this.getDraft(group);
    if (!draft.categoryId || !draft.pattern.trim()) return;

    this.savingGroupKey.set(group.key);
    try {
      const ok = await this.state.addRuleAndRecategorize({
        ruleType: draft.ruleType,
        pattern: draft.pattern,
        isRegex: draft.isRegex,
        merchant: draft.merchant,
        categoryId: draft.categoryId,
      });
      if (ok) {
        this.drafts.delete(group.key);
      }
    } finally {
      this.savingGroupKey.set(null);
    }
  }

  async ignoreGroupTransfer(group: ParetoGroup): Promise<void> {
    if (!group.iban) return;
    const source = group.sampleAccountIban;
    const msg = source
      ? `Ignorer tous les transferts bidirectionnels entre ${source} et ${group.iban} (${group.displayLabel}) ?`
      : `Ignorer tous les transferts impliquant le compte ${group.iban} (${group.displayLabel}) ?`;
    if (!window.confirm(msg)) return;

    await this.state.addIgnoredTransferRule({
      label: group.suggestedMerchant || group.displayLabel,
      source,
      destination: group.iban,
      bidirectional: true,
    });
  }
}
