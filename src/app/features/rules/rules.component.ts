import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  normalizeIban,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import { IbanGroup, KeywordRule, RulesConfig } from '../../models';

type RulesTab = 'iban' | 'keywords' | 'groups';

interface IbanGroupStatRow {
  group: IbanGroup;
  txCount: number;
  totalSigned: number;
}

@Component({
  selector: 'app-rules',
  standalone: true,
  imports: [CurrencyPipe, FormsModule, RouterLink],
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
            Catégories & Intercomptes →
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
        <button
          type="button"
          (click)="activeTab.set('groups')"
          class="border-b-2 px-4 py-2.5 text-sm font-semibold transition"
          [class]="
            activeTab() === 'groups'
              ? 'border-teal-600 text-teal-600 dark:border-teal-400 dark:text-teal-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          "
        >
          Groupes d’IBAN ({{ state.ibanGroups().length }})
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
                <option [value]="INTERACCOUNT_RULE_TARGET">Transaction intercompte</option>
                @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                  <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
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
              Aucune règle IBAN définie. Créez-en ici ou depuis l’écran « Transactions ».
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
                <option [value]="INTERACCOUNT_RULE_TARGET">Transaction intercompte</option>
                @for (opt of state.flatCategoryOptions(); track opt.category.id) {
                  <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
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

      <!-- ONGLET 3 : GROUPES D'IBAN -->
      @if (activeTab() === 'groups') {
        <div class="space-y-4">
          <div
            class="rounded-2xl border border-teal-100 bg-teal-50/70 p-4 text-xs text-teal-900 dark:border-teal-900/60 dark:bg-teal-950/40 dark:text-teal-200"
          >
            <p class="font-semibold">À quoi servent les groupes d’IBAN ?</p>
            <p class="mt-1 leading-relaxed text-teal-800/90 dark:text-teal-300/90">
              Lorsqu’un commerçant (ex. un restaurant) change d’IBAN ou utilise plusieurs comptes,
              regroupez ses IBAN ici ou directement depuis l’écran « Transactions » en cochant
              plusieurs transactions. Leurs montants sont alors consolidés sous un même nom dans le
              tableau de bord et la vue groupée.
            </p>
          </div>

          <datalist id="counterparty-ibans-datalist">
            @for (cp of state.detectedIbans().counterparties; track cp.iban) {
              <option [value]="cp.iban">{{ cp.label }}</option>
            }
          </datalist>

          <!-- Formulaire de création rapide d'un groupe -->
          <form
            (ngSubmit)="createIbanGroup()"
            class="grid grid-cols-1 gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900 sm:grid-cols-12 sm:items-end"
          >
            <div class="sm:col-span-4">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                Nom du groupe / commerçant
              </label>
              <input
                type="text"
                name="newGroupName"
                [(ngModel)]="newGroupName"
                placeholder="Ex : Pizzeria Mario"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-6">
              <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                IBAN(s) (séparés par une virgule)
              </label>
              <input
                type="text"
                name="newGroupIbans"
                list="counterparty-ibans-datalist"
                [(ngModel)]="newGroupIbans"
                placeholder="BE11 1111 1111 1111, BE22 2222 2222 2222"
                required
                class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-teal-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
              />
            </div>

            <div class="sm:col-span-2">
              <button
                type="submit"
                [disabled]="state.isSaving() || !newGroupName.trim() || !newGroupIbans.trim()"
                class="w-full rounded-xl bg-teal-600 px-3 py-2 text-xs font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
              >
                Créer groupe
              </button>
            </div>
          </form>

          @if (ibanGroupRows().length === 0) {
            <div
              class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
            >
              Aucun groupe d’IBAN défini pour le moment. Créez-en un ci-dessus ou cochez plusieurs
              transactions dans l’écran
              <a
                routerLink="/transactions"
                class="font-semibold text-teal-600 hover:underline dark:text-teal-400"
              >
                Transactions
              </a>
              .
            </div>
          } @else {
            <div class="space-y-3">
              @for (row of ibanGroupRows(); track row.group.id) {
                <div
                  class="rounded-2xl border border-slate-200 bg-white p-4 shadow-xs dark:border-slate-800 dark:bg-slate-900"
                >
                  <div class="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                    <div class="min-w-0 flex-1 space-y-2">
                      <div class="flex flex-wrap items-center gap-2">
                        @if (renamingGroupId() === row.group.id) {
                          <form
                            (ngSubmit)="saveRenameGroup(row.group.id)"
                            class="flex flex-wrap items-center gap-1.5"
                          >
                            <input
                              type="text"
                              name="renameInput"
                              [(ngModel)]="renameGroupName"
                              required
                              class="rounded-lg border border-teal-400 bg-white px-2.5 py-1 text-xs font-semibold text-slate-900 focus:outline-none dark:bg-slate-950 dark:text-white"
                            />
                            <button
                              type="submit"
                              [disabled]="state.isSaving() || !renameGroupName.trim()"
                              class="rounded-lg bg-teal-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-teal-500 disabled:opacity-50"
                            >
                              OK
                            </button>
                            <button
                              type="button"
                              (click)="cancelRenameGroup()"
                              class="rounded-lg border border-slate-200 px-2 py-1 text-[11px] text-slate-600 dark:border-slate-700 dark:text-slate-300"
                            >
                              Annuler
                            </button>
                          </form>
                        } @else {
                          <h3 class="text-sm font-bold text-slate-900 dark:text-white">
                            {{ row.group.name }}
                          </h3>
                        }
                        <span
                          class="rounded-full bg-teal-100 px-2 py-0.5 text-[10px] font-semibold text-teal-800 dark:bg-teal-950 dark:text-teal-300"
                        >
                          {{ row.group.ibans.length }} IBAN
                        </span>
                        <span
                          class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                        >
                          {{ row.txCount }} transaction(s)
                        </span>
                      </div>

                      <!-- Liste des IBAN membres -->
                      <div class="flex flex-wrap items-center gap-1.5">
                        @for (iban of row.group.ibans; track iban) {
                          <span
                            class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-slate-50 px-2 py-1 font-mono text-[11px] text-slate-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-200"
                          >
                            {{ formatIbanShort(iban) }}
                            <button
                              type="button"
                              (click)="removeIbanFromGroup(row.group, iban)"
                              [disabled]="state.isSaving()"
                              title="Retirer cet IBAN du groupe"
                              class="rounded text-slate-400 hover:text-rose-600 disabled:opacity-50 dark:hover:text-rose-400"
                            >
                              ×
                            </button>
                          </span>
                        }
                      </div>

                      <!-- Ajouter un IBAN supplémentaire au groupe -->
                      <form
                        (ngSubmit)="addIbanToGroup(row.group.id)"
                        class="flex max-w-md items-center gap-1.5 pt-1"
                      >
                        <input
                          type="text"
                          [name]="'addIban_' + row.group.id"
                          list="counterparty-ibans-datalist"
                          [ngModel]="addIbanInputs[row.group.id] || ''"
                          (ngModelChange)="addIbanInputs[row.group.id] = $event"
                          placeholder="Ajouter un IBAN…"
                          class="flex-1 rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-mono text-[11px] text-slate-900 placeholder:text-slate-400 focus:border-teal-500 focus:bg-white focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                        />
                        <button
                          type="submit"
                          [disabled]="state.isSaving() || !(addIbanInputs[row.group.id] || '').trim()"
                          class="rounded-lg border border-teal-200 bg-teal-50 px-2.5 py-1 text-[11px] font-semibold text-teal-800 hover:bg-teal-100 disabled:opacity-50 dark:border-teal-800 dark:bg-teal-950/60 dark:text-teal-300"
                        >
                          + IBAN
                        </button>
                      </form>
                    </div>

                    <!-- Montant total + actions -->
                    <div class="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
                      <p
                        class="text-base font-bold tabular-nums"
                        [class]="
                          row.totalSigned >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-rose-600 dark:text-rose-400'
                        "
                      >
                        {{ row.totalSigned | currency: 'EUR' : 'symbol' : '1.2-2' }}
                      </p>
                      <div class="flex flex-wrap items-center gap-2 text-xs">
                        <a
                          routerLink="/transactions"
                          [queryParams]="{ category: 'all', q: row.group.name }"
                          class="font-medium text-teal-700 hover:underline dark:text-teal-400"
                        >
                          Voir opérations
                        </a>
                        <button
                          type="button"
                          (click)="startRenameGroup(row.group)"
                          class="font-medium text-indigo-600 hover:underline dark:text-indigo-400"
                        >
                          Renommer
                        </button>
                        <button
                          type="button"
                          (click)="deleteIbanGroup(row.group)"
                          [disabled]="state.isSaving()"
                          class="font-medium text-rose-600 hover:underline dark:text-rose-400"
                        >
                          Supprimer
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              }
            </div>
          }
        </div>
      }
    </div>
  `,
})
export class RulesComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly activeTab = signal<RulesTab>('iban');
  readonly INTERACCOUNT_RULE_TARGET = '__interaccount__';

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

  // Form Groupes d'IBAN
  newGroupName = '';
  newGroupIbans = '';
  readonly renamingGroupId = signal<string | null>(null);
  renameGroupName = '';
  addIbanInputs: Record<string, string> = {};

  ngOnInit(): void {
    const tabParam = this.route.snapshot.queryParamMap.get('tab');
    if (tabParam === 'iban' || tabParam === 'keywords' || tabParam === 'groups') {
      this.activeTab.set(tabParam);
    }
  }

  readonly ibanGroupRows = computed<IbanGroupStatRow[]>(() => {
    const active = this.state.activeTransactions();
    return [...this.state.ibanGroups()]
      .sort((a, b) => a.name.localeCompare(b.name))
      .map((group) => {
        const ibanSet = new Set(group.ibans.map((i) => normalizeIban(i)).filter(Boolean));
        let txCount = 0;
        let totalSigned = 0;
        for (const tx of active) {
          const norm = normalizeIban(tx.counterpartyIban);
          if (norm && ibanSet.has(norm)) {
            txCount++;
            totalSigned += tx.amount;
          }
        }
        return { group, txCount, totalSigned };
      });
  });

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

    if (this.ibanCategoryId === this.INTERACCOUNT_RULE_TARGET) {
      const ok = await this.state.addInterAccountRule({
        label: this.ibanMerchant.trim() || iban,
        destination: iban,
        bidirectional: true,
        enabled: true,
      });
      if (ok) {
        this.ibanInput = '';
        this.ibanMerchant = '';
        this.ibanCategoryId = '';
      }
      return;
    }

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

    if (this.kwCategoryId === this.INTERACCOUNT_RULE_TARGET) {
      const nextInterAccount = [
        {
          id: this.state.generateId('ign'),
          label: merchant,
          keyword: pattern,
          isRegex: this.kwIsRegex,
          enabled: true,
        },
        ...(current.ignoredTransferRules ?? []),
      ];
      const nextKeywords = editId
        ? current.keywordRules.filter((r) => r.id !== editId)
        : current.keywordRules;
      const ok = await this.state.updateRulesAndRecategorize(
        {
          ...current,
          keywordRules: nextKeywords,
          ignoredTransferRules: nextInterAccount,
        },
        `Règle intercompte « ${merchant} » ajoutée.`,
      );
      if (ok) {
        this.cancelEditKeyword();
      }
      return;
    }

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

  // --- CRUD Groupes d'IBAN ---
  formatIbanShort(iban: string): string {
    const norm = normalizeIban(iban);
    return norm.replace(/(.{4})(?=.)/g, '$1 ');
  }

  async createIbanGroup(): Promise<void> {
    const name = this.newGroupName.trim();
    const ibans = this.newGroupIbans
      .split(/[,;\n]+/)
      .map((part) => normalizeIban(part))
      .filter(Boolean);
    if (!name || ibans.length === 0) return;

    const created = await this.state.assignIbansToGroup({ ibans, newGroupName: name });
    if (created) {
      this.newGroupName = '';
      this.newGroupIbans = '';
    }
  }

  async addIbanToGroup(groupId: string): Promise<void> {
    const raw = (this.addIbanInputs[groupId] ?? '').trim();
    const iban = normalizeIban(raw);
    if (!iban) return;

    const updated = await this.state.assignIbansToGroup({ ibans: [iban], groupId });
    if (updated) {
      this.addIbanInputs[groupId] = '';
    }
  }

  startRenameGroup(group: IbanGroup): void {
    this.renamingGroupId.set(group.id);
    this.renameGroupName = group.name;
  }

  cancelRenameGroup(): void {
    this.renamingGroupId.set(null);
    this.renameGroupName = '';
  }

  async saveRenameGroup(groupId: string): Promise<void> {
    const ok = await this.state.renameIbanGroup(groupId, this.renameGroupName);
    if (ok) {
      this.cancelRenameGroup();
    }
  }

  async removeIbanFromGroup(group: IbanGroup, iban: string): Promise<void> {
    const msg =
      group.ibans.length <= 1
        ? `Retirer le dernier IBAN supprimera le groupe « ${group.name} ». Continuer ?`
        : `Retirer ${this.formatIbanShort(iban)} du groupe « ${group.name} » ?`;
    if (!window.confirm(msg)) return;
    await this.state.removeIbanFromGroup(group.id, iban);
  }

  async deleteIbanGroup(group: IbanGroup): Promise<void> {
    if (!window.confirm(`Supprimer le groupe d’IBAN « ${group.name} » ?`)) return;
    await this.state.deleteIbanGroup(group.id);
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
        ibanGroups: Array.isArray(parsed.ibanGroups)
          ? parsed.ibanGroups
              .filter((g) => Boolean(g?.id && g?.name?.trim()))
              .map((g) => ({
                id: g.id,
                name: g.name.trim(),
                ibans: Array.from(
                  new Set((Array.isArray(g.ibans) ? g.ibans : []).map((i) => normalizeIban(i)).filter(Boolean)),
                ),
              }))
              .filter((g) => g.ibans.length > 0)
          : [],
        fileTags: Array.isArray(parsed.fileTags) ? parsed.fileTags : this.state.rules().fileTags ?? [],
        importedFileTags:
          parsed.importedFileTags && typeof parsed.importedFileTags === 'object'
            ? parsed.importedFileTags
            : this.state.rules().importedFileTags ?? {},
        accountFileTags:
          parsed.accountFileTags && typeof parsed.accountFileTags === 'object'
            ? parsed.accountFileTags
            : this.state.rules().accountFileTags ?? {},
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
