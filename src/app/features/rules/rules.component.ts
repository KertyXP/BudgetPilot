import { Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  normalizeIban,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import { KeywordRule, RulesConfig } from '../../models';

type RulesTab = 'iban' | 'keywords';

@Component({
  selector: 'app-rules',
  standalone: true,
  imports: [FormsModule, RouterLink],
  template: `
    <div class="space-y-6">
      <!-- En-tête + Lien Configuration -->
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Règles de catégorisation</h1>
          <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Toute modification met à jour <code class="font-mono text-xs">regles.json</code> sur
            Google Drive et recatégorise automatiquement vos transactions.
          </p>
        </div>

        <div class="flex flex-wrap gap-2">
          <a
            routerLink="/settings"
            class="inline-flex items-center gap-1.5 rounded-xl bg-indigo-50 px-3.5 py-2 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
          >
            Catégories & Transferts ignorés →
          </a>
          <button
            type="button"
            (click)="exportRulesJson()"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Exporter JSON
          </button>
          <label
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Importer JSON
            <input
              type="file"
              accept=".json,application/json"
              (change)="importRulesJson($event)"
              class="hidden"
            />
          </label>
        </div>
      </div>

      <!-- Onglets -->
      <div class="flex gap-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          (click)="activeTab.set('iban')"
          class="border-b-2 px-4 py-2.5 text-sm font-semibold transition"
          [class]="
            activeTab() === 'iban'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          "
        >
          Règles IBAN ({{ ibanEntries().length }})
        </button>
        <button
          type="button"
          (click)="activeTab.set('keywords')"
          class="border-b-2 px-4 py-2.5 text-sm font-semibold transition"
          [class]="
            activeTab() === 'keywords'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          "
        >
          Règles Mots-clés ({{ state.rules().keywordRules.length }})
        </button>
      </div>

      <!-- ONGLET 1 : RÈGLES IBAN -->
      @if (activeTab() === 'iban') {
        <div class="space-y-4">
          <form
            (ngSubmit)="saveIbanRule()"
            class="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-12 sm:items-end"
          >
            <div class="sm:col-span-4">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                IBAN de la contrepartie
              </label>
              <input
                type="text"
                name="ibanInput"
                [(ngModel)]="ibanInput"
                placeholder="BE68 5390 0754 7034"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-3">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nom du commerçant
              </label>
              <input
                type="text"
                name="ibanMerchant"
                [(ngModel)]="ibanMerchant"
                placeholder="Ex : Propriétaire Loyer"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-3">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Catégorie
              </label>
              <select
                name="ibanCategoryId"
                [(ngModel)]="ibanCategoryId"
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

            <div class="sm:col-span-2">
              <button
                type="submit"
                [disabled]="state.isSaving() || !ibanInput.trim() || !ibanCategoryId"
                class="w-full rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Enregistrer
              </button>
            </div>
          </form>

          @if (ibanEntries().length === 0) {
            <div class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Aucune règle IBAN définie. Créez-en ici ou depuis l’écran « À catégoriser ».
            </div>
          } @else {
            <div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table class="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                <thead class="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th class="px-4 py-3 font-semibold">IBAN</th>
                    <th class="px-4 py-3 font-semibold">Commerçant</th>
                    <th class="px-4 py-3 font-semibold">Catégorie</th>
                    <th class="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                  @for (entry of ibanEntries(); track entry.iban) {
                    <tr>
                      <td class="whitespace-nowrap px-4 py-3 font-mono text-slate-700 dark:text-slate-300">
                        {{ entry.iban }}
                      </td>
                      <td class="px-4 py-3 font-medium text-slate-900 dark:text-white">
                        {{ entry.merchant }}
                      </td>
                      <td class="px-4 py-3">
                        <span class="inline-flex items-center gap-1.5">
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            [style.background-color]="state.getCategoryColor(entry.categoryId)"
                          ></span>
                          {{ state.getCategoryFullLabel(entry.categoryId, 'Catégorie supprimée') }}
                        </span>
                      </td>
                      <td class="whitespace-nowrap px-4 py-3 text-right">
                        <button
                          type="button"
                          (click)="editIbanRule(entry.iban, entry.merchant, entry.categoryId)"
                          class="mr-2 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Éditer
                        </button>
                        <button
                          type="button"
                          (click)="deleteIbanRule(entry.iban)"
                          [disabled]="state.isSaving()"
                          class="font-medium text-rose-600 hover:underline dark:text-rose-400"
                        >
                          Supprimer
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }

      <!-- ONGLET 2 : RÈGLES MOTS-CLÉS -->
      @if (activeTab() === 'keywords') {
        <div class="space-y-4">
          <form
            (ngSubmit)="saveKeywordRule()"
            class="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-12 sm:items-end"
          >
            <div class="sm:col-span-4">
              <div class="mb-1 flex items-center justify-between">
                <label class="text-xs font-medium text-slate-600 dark:text-slate-400">
                  Mot-clé ou expression régulière
                </label>
                <label class="inline-flex cursor-pointer items-center gap-1 text-[11px] text-slate-500">
                  <input
                    type="checkbox"
                    name="kwIsRegex"
                    [(ngModel)]="kwIsRegex"
                    class="rounded border-slate-300 text-indigo-600"
                  />
                  Regex
                </label>
              </div>
              <input
                type="text"
                name="kwPattern"
                [(ngModel)]="kwPattern"
                placeholder="Ex : DELHAIZE ou ^CARREFOUR.*BRUX"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-3">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nom du commerçant
              </label>
              <input
                type="text"
                name="kwMerchant"
                [(ngModel)]="kwMerchant"
                placeholder="Ex : Delhaize"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-3">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Catégorie
              </label>
              <select
                name="kwCategoryId"
                [(ngModel)]="kwCategoryId"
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

            <div class="flex gap-2 sm:col-span-2">
              <button
                type="submit"
                [disabled]="state.isSaving() || !kwPattern.trim() || !kwCategoryId"
                class="flex-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                {{ editingKeywordId() ? 'Mettre à jour' : 'Ajouter' }}
              </button>
              @if (editingKeywordId()) {
                <button
                  type="button"
                  (click)="cancelEditKeyword()"
                  class="rounded-xl border border-slate-200 px-2.5 py-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                >
                  ×
                </button>
              }
            </div>
          </form>

          @if (state.rules().keywordRules.length === 0) {
            <div class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400">
              Aucune règle par mot-clé définie pour le moment.
            </div>
          } @else {
            <div class="overflow-x-auto rounded-2xl border border-slate-200 bg-white dark:border-slate-800 dark:bg-slate-900">
              <table class="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                <thead class="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th class="px-4 py-3 font-semibold">Motif</th>
                    <th class="px-4 py-3 font-semibold">Mode</th>
                    <th class="px-4 py-3 font-semibold">Commerçant</th>
                    <th class="px-4 py-3 font-semibold">Catégorie</th>
                    <th class="px-4 py-3 font-semibold">Corresp.</th>
                    <th class="px-4 py-3 text-right font-semibold">Actions</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800">
                  @for (rule of state.rules().keywordRules; track rule.id) {
                    <tr>
                      <td class="px-4 py-3 font-mono text-slate-800 dark:text-slate-200">
                        {{ rule.pattern }}
                      </td>
                      <td class="whitespace-nowrap px-4 py-3">
                        <span
                          class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          [class]="
                            rule.isRegex
                              ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                              : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300'
                          "
                        >
                          {{ rule.isRegex ? 'Regex' : 'Texte' }}
                        </span>
                      </td>
                      <td class="px-4 py-3 font-medium text-slate-900 dark:text-white">
                        {{ rule.merchant }}
                      </td>
                      <td class="px-4 py-3">
                        <span
                          class="inline-flex items-center gap-1.5"
                          [class.text-rose-600]="!isCategoryValid(rule.categoryId)"
                          [class.dark:text-rose-400]="!isCategoryValid(rule.categoryId)"
                        >
                          <span
                            class="h-2.5 w-2.5 shrink-0 rounded-full"
                            [style.background-color]="state.getCategoryColor(rule.categoryId)"
                          ></span>
                          {{ state.getCategoryFullLabel(rule.categoryId, 'Catégorie supprimée') }}
                        </span>
                      </td>
                      <td class="whitespace-nowrap px-4 py-3 font-mono text-slate-500 dark:text-slate-400">
                        {{ keywordMatchCount(rule) }}
                      </td>
                      <td class="whitespace-nowrap px-4 py-3 text-right">
                        <button
                          type="button"
                          (click)="startEditKeyword(rule)"
                          class="mr-2 font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Éditer
                        </button>
                        <button
                          type="button"
                          (click)="deleteKeywordRule(rule.id)"
                          [disabled]="state.isSaving()"
                          class="font-medium text-rose-600 hover:underline dark:text-rose-400"
                        >
                          Supprimer
                        </button>
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class RulesComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  readonly activeTab = signal<RulesTab>('iban');

  // Form IBAN
  ibanInput = '';
  ibanMerchant = '';
  ibanCategoryId = '';

  // Form Mot-clé
  readonly editingKeywordId = signal<string | null>(null);
  kwPattern = '';
  kwIsRegex = false;
  kwMerchant = '';
  kwCategoryId = '';

  readonly ibanEntries = computed(() =>
    Object.entries(this.state.rules().ibanRules)
      .map(([iban, target]) => ({
        iban,
        merchant: target.merchant,
        categoryId: target.categoryId,
      }))
      .sort((a, b) => a.merchant.localeCompare(b.merchant)),
  );

  isCategoryValid(categoryId: string): boolean {
    return this.state.categoryMap().has(categoryId);
  }

  keywordMatchCount(rule: KeywordRule): number {
    return this.state
      .activeTransactions()
      .filter((tx) => this.engine.matchesKeywordRule(tx, rule)).length;
  }

  // --- CRUD Règles IBAN ---
  editIbanRule(iban: string, merchant: string, categoryId: string): void {
    this.ibanInput = iban;
    this.ibanMerchant = merchant;
    this.ibanCategoryId = categoryId;
  }

  async saveIbanRule(): Promise<void> {
    const iban = normalizeIban(this.ibanInput);
    if (!iban || !this.ibanCategoryId) return;

    const current = this.state.rules();
    const updated: RulesConfig = {
      ...current,
      ibanRules: {
        ...current.ibanRules,
        [iban]: {
          merchant: this.ibanMerchant.trim() || iban,
          categoryId: this.ibanCategoryId,
        },
      },
    };

    const ok = await this.state.updateRulesAndRecategorize(
      updated,
      `Règle IBAN « ${iban} » enregistrée.`,
    );
    if (ok) {
      this.ibanInput = '';
      this.ibanMerchant = '';
      this.ibanCategoryId = '';
    }
  }

  async deleteIbanRule(iban: string): Promise<void> {
    const current = this.state.rules();
    const updatedIban = { ...current.ibanRules };
    delete updatedIban[iban];
    await this.state.updateRulesAndRecategorize(
      { ...current, ibanRules: updatedIban },
      `Règle IBAN « ${iban} » supprimée.`,
    );
  }

  // --- CRUD Règles Mots-clés ---
  startEditKeyword(rule: KeywordRule): void {
    this.editingKeywordId.set(rule.id);
    this.kwPattern = rule.pattern;
    this.kwIsRegex = rule.isRegex;
    this.kwMerchant = rule.merchant;
    this.kwCategoryId = rule.categoryId;
  }

  cancelEditKeyword(): void {
    this.editingKeywordId.set(null);
    this.kwPattern = '';
    this.kwIsRegex = false;
    this.kwMerchant = '';
    this.kwCategoryId = '';
  }

  async saveKeywordRule(): Promise<void> {
    const pattern = this.kwPattern.trim();
    if (!pattern || !this.kwCategoryId) return;

    if (this.kwIsRegex) {
      try {
        new RegExp(pattern, 'i');
      } catch {
        this.toast.error(
          'Regex invalide',
          'Veuillez vérifier la syntaxe de votre expression régulière.',
        );
        return;
      }
    }

    const current = this.state.rules();
    const editId = this.editingKeywordId();
    const merchant = this.kwMerchant.trim() || pattern;

    let updatedKeywords: KeywordRule[];
    if (editId) {
      updatedKeywords = current.keywordRules.map((r) =>
        r.id === editId
          ? { ...r, pattern, isRegex: this.kwIsRegex, merchant, categoryId: this.kwCategoryId }
          : r,
      );
    } else {
      updatedKeywords = [
        {
          id: this.state.generateId('kw'),
          pattern,
          isRegex: this.kwIsRegex,
          merchant,
          categoryId: this.kwCategoryId,
        },
        ...current.keywordRules,
      ];
    }

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, keywordRules: updatedKeywords },
      editId ? 'Règle mot-clé mise à jour.' : 'Règle mot-clé ajoutée.',
    );
    if (ok) {
      this.cancelEditKeyword();
    }
  }

  async deleteKeywordRule(id: string): Promise<void> {
    const current = this.state.rules();
    const updatedKeywords = current.keywordRules.filter((r) => r.id !== id);
    await this.state.updateRulesAndRecategorize(
      { ...current, keywordRules: updatedKeywords },
      'Règle mot-clé supprimée.',
    );
  }

  // --- Export / Import secours regles.json ---
  exportRulesJson(): void {
    const blob = new Blob([JSON.stringify(this.state.rules(), null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const projectName = this.state.activeProject()?.name ?? 'budgetpilot';
    a.download = `regles_${projectName}.json`;
    a.click();
    URL.revokeObjectURL(url);
  }

  async importRulesJson(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    input.value = '';

    try {
      const text = await file.text();
      const parsed = JSON.parse(text) as Partial<RulesConfig>;
      if (!Array.isArray(parsed.categories)) {
        throw new Error('Le fichier JSON doit contenir un tableau "categories".');
      }

      const normalized: RulesConfig = {
        categories: parsed.categories.map((c) => ({ ...c, color: c.color || '#94a3b8' })),
        ibanRules: parsed.ibanRules && typeof parsed.ibanRules === 'object' ? parsed.ibanRules : {},
        keywordRules: Array.isArray(parsed.keywordRules) ? parsed.keywordRules : [],
        ignoredTransferRules: Array.isArray(parsed.ignoredTransferRules)
          ? parsed.ignoredTransferRules
          : [],
      };

      await this.state.updateRulesAndRecategorize(
        normalized,
        'Fichier regles.json importé et appliqué sur Google Drive.',
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Format JSON invalide.';
      this.toast.error('Import regles.json échoué', msg);
    }
  }
}
