import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { NgTemplateOutlet } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import {
  CategorizationEngineService,
  normalizeIban,
} from '../../core/services/categorization-engine.service';
import { ToastService } from '../../core/services/toast.service';
import {
  CATEGORY_COLOR_PALETTE,
  Category,
  DEFAULT_CATEGORIES,
  IgnoredTransferRule,
  RulesConfig,
  getCategoryAndDescendantIds,
} from '../../models';

type SettingsTab = 'categories' | 'transfers';

@Component({
  selector: 'app-settings',
  standalone: true,
  imports: [NgTemplateOutlet, FormsModule, RouterLink],
  template: `
    <div class="space-y-6">
      <!-- En-tête -->
      <div class="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Configuration</h1>
          <p class="mt-1 text-sm text-slate-500 dark:text-slate-400">
            Personnalisez vos catégories à 2 niveaux, leurs couleurs et les règles de transactions
            intercompte. Sauvegardé automatiquement dans <code class="font-mono text-xs">regles.json</code> sur
            Google Drive.
          </p>
        </div>

        <div class="flex flex-wrap gap-2">
          <button
            type="button"
            (click)="exportRulesJson()"
            class="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Exporter regles.json
          </button>
          <label
            class="inline-flex cursor-pointer items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
          >
            Importer regles.json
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
      <div class="flex flex-wrap gap-2 border-b border-slate-200 dark:border-slate-800">
        <button
          type="button"
          (click)="activeTab.set('categories')"
          class="border-b-2 px-4 py-2.5 text-sm font-semibold transition"
          [class]="
            activeTab() === 'categories'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          "
        >
          Catégories 2 niveaux ({{ state.level1Categories().length }} / {{ state.rules().categories.length }})
        </button>

        <button
          type="button"
          (click)="activeTab.set('transfers')"
          class="inline-flex items-center gap-2 border-b-2 px-4 py-2.5 text-sm font-semibold transition"
          [class]="
            activeTab() === 'transfers'
              ? 'border-indigo-600 text-indigo-600 dark:border-indigo-400 dark:text-indigo-400'
              : 'border-transparent text-slate-500 hover:text-slate-800 dark:text-slate-400 dark:hover:text-slate-200'
          "
        >
          Intercomptes ({{ interAccountRules().length }})
          @if (state.interAccountCount() > 0) {
            <span
              class="rounded-full bg-sky-100 px-2 py-0.5 text-[10px] font-bold text-sky-700 dark:bg-sky-950/70 dark:text-sky-300"
            >
              {{ state.interAccountCount() }}
            </span>
          }
        </button>

        <a
          routerLink="/rules"
          class="ml-auto self-center px-3 py-1.5 text-xs font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
        >
          Règles IBAN & Mots-clés →
        </a>
      </div>

      <!-- ========================================================= -->
      <!-- ONGLET 1 : CATÉGORIES (2 NIVEAUX + COULEURS)              -->
      <!-- ========================================================= -->
      @if (activeTab() === 'categories') {
        <div class="space-y-5">
          <!-- Formulaire ajout / édition -->
          <form
            (ngSubmit)="saveCategory()"
            class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-sm font-bold text-slate-900 dark:text-white">
                @if (editingCategoryId()) {
                  Modifier la catégorie
                } @else if (catParentId) {
                  Nouvelle sous-catégorie (niveau 2)
                } @else {
                  Nouvelle catégorie (niveau 1 ou 2)
                }
              </h2>

              <button
                type="button"
                (click)="applyFortisTemplate()"
                [disabled]="state.isSaving()"
                class="rounded-xl border border-indigo-200 bg-indigo-50 px-3 py-1.5 text-xs font-semibold text-indigo-700 transition hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-900/70 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
              >
                Appliquer le modèle Fortis (2 niveaux)
              </button>
            </div>

            <div class="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-end">
              <!-- Nom -->
              <div class="sm:col-span-4">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Nom de la catégorie
                </label>
                <input
                  type="text"
                  name="catName"
                  [(ngModel)]="catName"
                  placeholder="Ex : Frais fixes, Courses, Café & snack…"
                  required
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <!-- Catégorie parente -->
              <div class="sm:col-span-4">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Catégorie parente
                </label>
                <select
                  name="catParentId"
                  [(ngModel)]="catParentId"
                  (ngModelChange)="onParentSelectionChanged($event)"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                >
                  <option value="">Aucune — Catégorie principale (racine)</option>
                  @for (opt of availableParentOptions(); track opt.category.id) {
                    <option [value]="opt.category.id">{{ opt.indentedLabel }}</option>
                  }
                </select>
              </div>

              <!-- Couleur -->
              <div class="sm:col-span-2">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Couleur
                </label>
                <div class="flex items-center gap-2">
                  <input
                    type="color"
                    name="catColor"
                    [(ngModel)]="catColor"
                    class="h-9 w-11 cursor-pointer rounded-lg border border-slate-300 bg-transparent p-0.5 dark:border-slate-700"
                  />
                  <span class="font-mono text-xs text-slate-500 dark:text-slate-400">
                    {{ catColor }}
                  </span>
                </div>
              </div>

              <!-- Boutons -->
              <div class="flex gap-2 sm:col-span-2">
                <button
                  type="submit"
                  [disabled]="state.isSaving() || !catName.trim()"
                  class="flex-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {{ editingCategoryId() ? 'Mettre à jour' : 'Ajouter' }}
                </button>
                @if (editingCategoryId() || catParentId) {
                  <button
                    type="button"
                    (click)="cancelEditCategory()"
                    class="rounded-xl border border-slate-200 px-2.5 py-2 text-xs text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    title="Réinitialiser le formulaire"
                  >
                    ×
                  </button>
                }
              </div>
            </div>

            <!-- Palette de couleurs + option transfert interne -->
            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <div class="flex flex-wrap items-center gap-1.5">
                <span class="mr-1 text-[11px] font-medium text-slate-400">Palette :</span>
                @for (swatch of colorPalette; track swatch) {
                  <button
                    type="button"
                    (click)="catColor = swatch"
                    class="h-5 w-5 rounded-full transition hover:scale-110"
                    [style.background-color]="swatch"
                    [class.ring-2]="catColor.toLowerCase() === swatch.toLowerCase()"
                    [class.ring-offset-2]="catColor.toLowerCase() === swatch.toLowerCase()"
                    [class.ring-slate-900]="catColor.toLowerCase() === swatch.toLowerCase()"
                    [class.dark:ring-white]="catColor.toLowerCase() === swatch.toLowerCase()"
                    [attr.aria-label]="'Couleur ' + swatch"
                  ></button>
                }
              </div>

              <label class="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-600 dark:text-slate-300">
                <input
                  type="checkbox"
                  name="catTransfer"
                  [(ngModel)]="catIsInternalTransfer"
                  class="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                Transfert interne (excluable dans le tableau de bord)
              </label>
            </div>
          </form>

          <!-- Arborescence 2 niveaux -->
          <div class="grid grid-cols-1 gap-4 lg:grid-cols-2">
            @for (node of state.categoryTree(); track node.parent.id) {
              <section
                class="flex flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-xs dark:border-slate-800 dark:bg-slate-900"
              >
                <!-- En-tête Niveau 1 -->
                <div
                  class="flex items-center justify-between gap-3 border-b border-slate-100 px-4 py-3.5 dark:border-slate-800"
                  [style.border-left-width.px]="5"
                  [style.border-left-color]="node.parent.color"
                >
                  <div class="flex min-w-0 items-center gap-2.5">
                    <label
                      class="relative flex h-6 w-6 shrink-0 cursor-pointer items-center justify-center rounded-full ring-2 ring-slate-200 transition hover:scale-105 dark:ring-slate-700"
                      [style.background-color]="node.parent.color"
                      title="Changer la couleur rapidement"
                    >
                      <input
                        type="color"
                        [value]="node.parent.color"
                        (change)="quickUpdateColor(node.parent, $event)"
                        [disabled]="state.isSaving()"
                        class="sr-only"
                      />
                    </label>
                    <div class="min-w-0">
                      <div class="flex flex-wrap items-center gap-2">
                        <h3 class="truncate text-sm font-bold text-slate-900 dark:text-white">
                          {{ node.parent.name }}
                        </h3>
                        <span
                          class="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold text-slate-500 dark:bg-slate-800 dark:text-slate-400"
                        >
                          {{ node.children.length }} sous-cat.
                        </span>
                        @if (node.parent.isInternalTransfer) {
                          <span
                            class="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-semibold text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          >
                            Transfert interne
                          </span>
                        }
                      </div>
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-1">
                    <button
                      type="button"
                      (click)="prepareAddSubcategory(node.parent)"
                      class="rounded-lg bg-indigo-50 px-2 py-1 text-[11px] font-semibold text-indigo-700 hover:bg-indigo-100 dark:bg-indigo-950/60 dark:text-indigo-300 dark:hover:bg-indigo-950"
                      title="Ajouter une sous-catégorie"
                    >
                      + Sous-cat.
                    </button>
                    <button
                      type="button"
                      (click)="startEditCategory(node.parent)"
                      class="rounded-lg px-2 py-1 text-xs font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      Éditer
                    </button>
                    <button
                      type="button"
                      (click)="deleteCategory(node.parent)"
                      [disabled]="state.isSaving()"
                      class="rounded-lg px-2 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/50"
                    >
                      Suppr.
                    </button>
                  </div>
                </div>

                <!-- Liste récursive des sous-catégories -->
                <ng-template #settingsSubNodeTpl let-subNode="subNode">
                  <li class="space-y-1.5">
                    <div
                      class="flex items-center justify-between gap-2 rounded-xl bg-slate-50 px-3 py-2 dark:bg-slate-800/60"
                    >
                      <div class="flex min-w-0 items-center gap-2.5">
                        <label
                          class="relative flex h-4 w-4 shrink-0 cursor-pointer items-center justify-center rounded-full ring-1 ring-slate-300 transition hover:scale-110 dark:ring-slate-600"
                          [style.background-color]="subNode.category.color"
                          title="Changer la couleur rapidement"
                        >
                          <input
                            type="color"
                            [value]="subNode.category.color"
                            (change)="quickUpdateColor(subNode.category, $event)"
                            [disabled]="state.isSaving()"
                            class="sr-only"
                          />
                        </label>
                        <span class="truncate text-xs font-medium text-slate-800 dark:text-slate-200">
                          {{ subNode.category.name }}
                        </span>
                        <span class="hidden font-mono text-[10px] text-slate-400 sm:inline">
                          {{ subNode.category.color }}
                        </span>
                      </div>

                      <div class="flex shrink-0 items-center gap-1">
                        <button
                          type="button"
                          (click)="prepareAddSubcategory(subNode.category)"
                          class="rounded-md px-1.5 py-0.5 text-[11px] font-semibold text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60"
                          title="Ajouter une sous-catégorie"
                        >
                          + Sous-cat.
                        </button>
                        <button
                          type="button"
                          (click)="startEditCategory(subNode.category)"
                          class="rounded-md px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-100 dark:text-slate-300 dark:hover:bg-slate-800"
                        >
                          Éditer
                        </button>
                        <button
                          type="button"
                          (click)="deleteCategory(subNode.category)"
                          [disabled]="state.isSaving()"
                          class="rounded-md px-2 py-0.5 text-[11px] font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
                        >
                          Suppr.
                        </button>
                      </div>
                    </div>

                    @if (subNode.children.length > 0) {
                      <ul class="ml-4 space-y-1.5 border-l border-slate-200 pl-2.5 dark:border-slate-700">
                        @for (nested of subNode.children; track nested.category.id) {
                          <ng-container
                            [ngTemplateOutlet]="settingsSubNodeTpl"
                            [ngTemplateOutletContext]="{ subNode: nested }"
                          />
                        }
                      </ul>
                    }
                  </li>
                </ng-template>

                <div class="flex-1 p-3">
                  @if (node.children.length === 0) {
                    <div
                      class="flex items-center justify-between rounded-xl border border-dashed border-slate-200 px-3 py-2.5 text-xs text-slate-400 dark:border-slate-800"
                    >
                      <span>Aucune sous-catégorie (utilisable directement)</span>
                      <button
                        type="button"
                        (click)="prepareAddSubcategory(node.parent)"
                        class="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                      >
                        Ajouter →
                      </button>
                    </div>
                  } @else {
                    <ul class="space-y-1.5">
                      @for (child of node.children; track child.category.id) {
                        <ng-container
                          [ngTemplateOutlet]="settingsSubNodeTpl"
                          [ngTemplateOutletContext]="{ subNode: child }"
                        />
                      }
                    </ul>
                  }
                </div>
              </section>
            }
          </div>
        </div>
      }

      <!-- ========================================================= -->
      <!-- ONGLET 2 : TRANSACTIONS INTERCOMPTE (SOURCE / DESTINATION)-->
      <!-- ========================================================= -->
      @if (activeTab() === 'transfers') {
        <div class="space-y-5">
          <!-- Explication -->
          <div
            class="rounded-2xl border border-indigo-100 bg-indigo-50/70 p-4 text-xs text-indigo-900 dark:border-indigo-900/60 dark:bg-indigo-950/40 dark:text-indigo-200"
          >
            <p class="font-semibold">Comment fonctionnent les règles intercompte ?</p>
            <p class="mt-1 leading-relaxed text-indigo-800/90 dark:text-indigo-300/90">
              Les transactions correspondantes sont automatiquement classées comme
              <strong>transactions intercompte</strong> : elles apparaissent dans l’onglet
              <strong>Intercomptes</strong> du tableau de bord (sans fausser vos dépenses ni vos
              rentrées) et restent consultables dans l’écran « Transactions ». Pour une sortie, la
              <strong>source</strong> est votre compte (<code class="font-mono">Numéro de compte</code> Fortis)
              et la <strong>destination</strong> est la contrepartie ; pour un virement entrant, c’est
              l’inverse. Laissez un champ vide pour détecter tout transfert impliquant l’autre compte.
            </p>
          </div>

          <!-- Datalist d'autocomplétion des IBAN détectés -->
          <datalist id="detected-accounts-datalist">
            @for (own of state.detectedIbans().own; track own) {
              <option [value]="own">Mon compte ({{ own }})</option>
            }
            @for (cp of state.detectedIbans().counterparties; track cp.iban) {
              <option [value]="cp.iban">{{ cp.label }}</option>
            }
          </datalist>

          <!-- Formulaire ajout / édition règle intercompte -->
          <form
            (ngSubmit)="saveTransferRule()"
            class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
          >
            <div class="flex flex-wrap items-center justify-between gap-2">
              <h2 class="text-sm font-bold text-slate-900 dark:text-white">
                {{
                  editingTransferId()
                    ? 'Modifier la règle intercompte'
                    : 'Ajouter une règle intercompte'
                }}
              </h2>
              @if (transferSource().trim() || transferDestination().trim()) {
                <span
                  class="rounded-full px-2.5 py-0.5 text-xs font-semibold"
                  [class]="
                    draftTransferMatchCount() > 0
                      ? 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300'
                      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-400'
                  "
                >
                  Aperçu : {{ draftTransferMatchCount() }} transaction(s) correspondante(s)
                </span>
              }
            </div>

            <div class="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-end">
              <div class="sm:col-span-3">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Libellé (optionnel)
                </label>
                <input
                  type="text"
                  name="transferLabel"
                  [ngModel]="transferLabel()"
                  (ngModelChange)="transferLabel.set($event)"
                  placeholder="Ex : Virements épargne"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div class="sm:col-span-3">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Source (IBAN ou nom)
                </label>
                <input
                  type="text"
                  name="transferSource"
                  list="detected-accounts-datalist"
                  [ngModel]="transferSource()"
                  (ngModelChange)="transferSource.set($event)"
                  placeholder="Vide = toutes sources"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div class="sm:col-span-3">
                <label class="mb-1 block text-xs font-medium text-slate-600 dark:text-slate-400">
                  Destination (IBAN ou nom)
                </label>
                <input
                  type="text"
                  name="transferDestination"
                  list="detected-accounts-datalist"
                  [ngModel]="transferDestination()"
                  (ngModelChange)="transferDestination.set($event)"
                  placeholder="Vide = toutes destinations"
                  class="w-full rounded-xl border border-slate-300 bg-white px-3 py-2 font-mono text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-white"
                />
              </div>

              <div class="flex gap-2 sm:col-span-3">
                <button
                  type="submit"
                  [disabled]="
                    state.isSaving() ||
                    (!transferSource().trim() && !transferDestination().trim())
                  "
                  class="flex-1 rounded-xl bg-indigo-600 px-3 py-2 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  {{ editingTransferId() ? 'Mettre à jour' : 'Ajouter' }}
                </button>
                @if (editingTransferId()) {
                  <button
                    type="button"
                    (click)="cancelEditTransfer()"
                    class="rounded-xl border border-slate-200 px-2.5 py-2 text-xs text-slate-600 dark:border-slate-700 dark:text-slate-300"
                  >
                    ×
                  </button>
                }
              </div>
            </div>

            <div class="flex flex-wrap items-center justify-between gap-3 border-t border-slate-100 pt-3 dark:border-slate-800">
              <label class="inline-flex cursor-pointer items-center gap-2 text-xs font-medium text-slate-700 dark:text-slate-300">
                <input
                  type="checkbox"
                  name="transferBidirectional"
                  [ngModel]="transferBidirectional()"
                  (ngModelChange)="transferBidirectional.set($event)"
                  class="h-4 w-4 rounded border-slate-300 text-indigo-600"
                />
                Bidirectionnel (détecter aussi dans le sens inverse Destination → Source)
              </label>

              @if (state.detectedIbans().own.length > 0) {
                <div class="flex flex-wrap items-center gap-1.5 text-[11px]">
                  <span class="text-slate-400">Mes comptes détectés :</span>
                  @for (own of state.detectedIbans().own; track own) {
                    <button
                      type="button"
                      (click)="fillOwnAccount(own)"
                      class="rounded-lg border border-slate-200 bg-slate-50 px-2 py-0.5 font-mono text-[11px] text-slate-700 hover:border-indigo-300 hover:text-indigo-700 dark:border-slate-700 dark:bg-slate-800 dark:text-slate-300"
                      title="Cliquer pour remplir Source ou Destination"
                    >
                      {{ own }}
                    </button>
                  }
                </div>
              }
            </div>
          </form>

          <!-- Liste des règles intercompte -->
          @if (interAccountRules().length === 0) {
            <div
              class="rounded-2xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500 dark:border-slate-800 dark:bg-slate-900 dark:text-slate-400"
            >
              Aucune règle intercompte définie. Ajoutez vos comptes propres (épargne,
              compte commun…) ci-dessus pour suivre vos transferts intercompte dans leur onglet dédié.
            </div>
          } @else {
            <div class="space-y-2.5">
              @for (rule of interAccountRules(); track rule.id) {
                <div
                  class="flex flex-col gap-3 rounded-2xl border border-slate-200 bg-white p-4 shadow-xs transition dark:border-slate-800 dark:bg-slate-900 sm:flex-row sm:items-center sm:justify-between"
                  [class.opacity-60]="rule.enabled === false"
                >
                  <div class="min-w-0 space-y-1.5">
                    <div class="flex flex-wrap items-center gap-2">
                      <label class="inline-flex cursor-pointer items-center">
                        <input
                          type="checkbox"
                          [checked]="rule.enabled !== false"
                          (change)="toggleTransferRule(rule)"
                          [disabled]="state.isSaving()"
                          class="h-4 w-4 rounded border-slate-300 text-indigo-600"
                          title="Activer / désactiver cette règle"
                        />
                      </label>
                      @if (rule.label) {
                        <span class="text-sm font-bold text-slate-900 dark:text-white">
                          {{ rule.label }}
                        </span>
                      }
                      <span
                        class="rounded-full bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                      >
                        {{ countMatchesForRule(rule) }} transaction(s)
                      </span>
                    </div>

                    <div class="flex flex-wrap items-center gap-2 text-xs">
                      @if (rule.keyword) {
                        <span
                          class="rounded-full px-2 py-0.5 text-[10px] font-semibold"
                          [class]="
                            rule.isRegex
                              ? 'bg-violet-100 text-violet-700 dark:bg-violet-950 dark:text-violet-300'
                              : 'bg-amber-100 text-amber-800 dark:bg-amber-950 dark:text-amber-300'
                          "
                        >
                          {{ rule.isRegex ? 'Regex' : 'Mot-clé' }}
                        </span>
                        <span
                          class="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {{ rule.keyword }}
                        </span>
                      } @else {
                        <span
                          class="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {{ rule.source || 'Toutes sources' }}
                        </span>
                        <span class="font-bold text-indigo-600 dark:text-indigo-400">
                          {{ rule.bidirectional ? '↔' : '→' }}
                        </span>
                        <span
                          class="rounded-lg bg-slate-100 px-2.5 py-1 font-mono text-slate-700 dark:bg-slate-800 dark:text-slate-200"
                        >
                          {{ rule.destination || 'Toutes destinations' }}
                        </span>
                      }
                    </div>
                  </div>

                  <div class="flex shrink-0 items-center gap-2">
                    @if (!rule.keyword) {
                      <button
                        type="button"
                        (click)="startEditTransfer(rule)"
                        class="rounded-lg px-2.5 py-1 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/60"
                      >
                        Éditer
                      </button>
                    }
                    <button
                      type="button"
                      (click)="deleteTransferRule(rule.id)"
                      [disabled]="state.isSaving()"
                      class="rounded-lg px-2.5 py-1 text-xs font-medium text-rose-600 hover:bg-rose-50 dark:text-rose-400 dark:hover:bg-rose-950/60"
                    >
                      Supprimer
                    </button>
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
export class SettingsComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);
  private readonly route = inject(ActivatedRoute);

  readonly colorPalette = CATEGORY_COLOR_PALETTE;
  readonly activeTab = signal<SettingsTab>('categories');

  ngOnInit(): void {
    const tab = this.route.snapshot.queryParamMap.get('tab');
    if (tab === 'transfers' || tab === 'interaccount') {
      this.activeTab.set('transfers');
    }
  }

  // --- Form Catégorie ---
  readonly editingCategoryId = signal<string | null>(null);
  catName = '';
  catParentId = '';
  catColor = '#3b82f6';
  catIsInternalTransfer = false;

  // --- Form Règle intercompte ---
  readonly editingTransferId = signal<string | null>(null);
  readonly transferLabel = signal('');
  readonly transferSource = signal('');
  readonly transferDestination = signal('');
  readonly transferBidirectional = signal(true);

  readonly interAccountRules = computed(() => this.state.rules().ignoredTransferRules ?? []);

  readonly availableParentOptions = computed(() => {
    const editId = this.editingCategoryId();
    const excluded = editId
      ? getCategoryAndDescendantIds(editId, this.state.rules().categories)
      : null;
    return this.state
      .flatCategoryOptions()
      .filter((opt) => !excluded || !excluded.has(opt.category.id));
  });

  readonly draftTransferMatchCount = computed(() => {
    const src = this.transferSource().trim();
    const dst = this.transferDestination().trim();
    if (!src && !dst) return 0;

    const draftRule: IgnoredTransferRule = {
      id: '__draft__',
      source: src || undefined,
      destination: dst || undefined,
      bidirectional: this.transferBidirectional(),
      enabled: true,
    };

    return this.state
      .transactions()
      .filter((tx) => this.engine.matchesIgnoredTransferRule(tx, draftRule)).length;
  });

  // --- CRUD Catégories ---
  prepareAddSubcategory(parent: Category): void {
    this.editingCategoryId.set(null);
    this.catName = '';
    this.catParentId = parent.id;
    this.catColor = parent.color;
    this.catIsInternalTransfer = Boolean(parent.isInternalTransfer);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  onParentSelectionChanged(parentId: string): void {
    if (parentId && !this.editingCategoryId()) {
      const parent = this.state.categoryMap().get(parentId);
      if (parent?.color) {
        this.catColor = parent.color;
      }
    }
  }

  startEditCategory(cat: Category): void {
    this.editingCategoryId.set(cat.id);
    this.catName = cat.name;
    this.catParentId = cat.parentId ?? '';
    this.catColor = cat.color || '#3b82f6';
    this.catIsInternalTransfer = Boolean(cat.isInternalTransfer);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEditCategory(): void {
    this.editingCategoryId.set(null);
    this.catName = '';
    this.catParentId = '';
    this.catColor = '#3b82f6';
    this.catIsInternalTransfer = false;
  }

  async saveCategory(): Promise<void> {
    const name = this.catName.trim();
    if (!name) return;

    const current = this.state.rules();
    const editId = this.editingCategoryId();
    const parentId = this.catParentId.trim() || undefined;

    let updatedCategories: Category[];
    if (editId) {
      const forbiddenParents = getCategoryAndDescendantIds(editId, current.categories);
      updatedCategories = current.categories.map((c) => {
        if (c.id !== editId) return c;
        const next: Category = {
          ...c,
          name,
          color: this.catColor,
          isInternalTransfer: this.catIsInternalTransfer,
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
        color: this.catColor,
        isInternalTransfer: this.catIsInternalTransfer,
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
      this.cancelEditCategory();
    }
  }

  async quickUpdateColor(cat: Category, event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const nextColor = input.value;
    if (!nextColor || nextColor === cat.color) return;

    const current = this.state.rules();
    const updatedCategories = current.categories.map((c) =>
      c.id === cat.id ? { ...c, color: nextColor } : c,
    );

    await this.state.updateRulesAndRecategorize(
      { ...current, categories: updatedCategories },
      `Couleur de « ${cat.name} » mise à jour.`,
    );
  }

  async deleteCategory(cat: Category): Promise<void> {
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

    await this.state.updateRulesAndRecategorize(
      {
        ...current,
        categories: updatedCategories,
        ibanRules: updatedIbanRules,
        keywordRules: updatedKeywordRules,
      },
      `Catégorie « ${cat.name} » supprimée.`,
    );

    if (this.editingCategoryId() && idsToRemove.has(this.editingCategoryId()!)) {
      this.cancelEditCategory();
    }
  }

  async applyFortisTemplate(): Promise<void> {
    const confirmed = window.confirm(
      'Remplacer vos catégories actuelles par le modèle par défaut à 2 niveaux (inspiré de Fortis : Frais fixes, Alimentation et boissons, Divers, etc.) ? Vos règles intercompte seront conservées.',
    );
    if (!confirmed) return;

    const current = this.state.rules();
    const nextCategories = DEFAULT_CATEGORIES.map((c) => ({ ...c }));

    await this.state.updateRulesAndRecategorize(
      {
        ...current,
        categories: nextCategories,
      },
      'Modèle de catégories Fortis (2 niveaux) appliqué.',
    );
    this.cancelEditCategory();
  }

  // --- CRUD Transferts ignorés ---
  fillOwnAccount(iban: string): void {
    if (!this.transferSource().trim()) {
      this.transferSource.set(iban);
    } else if (!this.transferDestination().trim()) {
      this.transferDestination.set(iban);
    } else {
      this.transferSource.set(iban);
    }
  }

  startEditTransfer(rule: IgnoredTransferRule): void {
    this.editingTransferId.set(rule.id);
    this.transferLabel.set(rule.label ?? '');
    this.transferSource.set(rule.source ?? '');
    this.transferDestination.set(rule.destination ?? '');
    this.transferBidirectional.set(rule.bidirectional ?? true);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  cancelEditTransfer(): void {
    this.editingTransferId.set(null);
    this.transferLabel.set('');
    this.transferSource.set('');
    this.transferDestination.set('');
    this.transferBidirectional.set(true);
  }

  async saveTransferRule(): Promise<void> {
    const rawSource = this.transferSource().trim();
    const rawDestination = this.transferDestination().trim();
    if (!rawSource && !rawDestination) return;

    // Normalise les IBAN s'ils ressemblent à un IBAN, sinon garde le texte tel quel
    const source = rawSource ? this.normalizeIfIban(rawSource) : undefined;
    const destination = rawDestination ? this.normalizeIfIban(rawDestination) : undefined;
    const label = this.transferLabel().trim() || undefined;
    const bidirectional = this.transferBidirectional();

    const current = this.state.rules();
    const existingList = current.ignoredTransferRules ?? [];
    const editId = this.editingTransferId();

    let updatedList: IgnoredTransferRule[];
    if (editId) {
      updatedList = existingList.map((r) =>
        r.id === editId
          ? { ...r, label, source, destination, bidirectional }
          : r,
      );
    } else {
      const created: IgnoredTransferRule = {
        id: this.state.generateId('ign'),
        label,
        source,
        destination,
        bidirectional,
        enabled: true,
      };
      updatedList = [created, ...existingList];
    }

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      editId ? 'Règle intercompte mise à jour.' : 'Règle intercompte ajoutée.',
    );

    if (ok) {
      this.cancelEditTransfer();
    }
  }

  async toggleTransferRule(rule: IgnoredTransferRule): Promise<void> {
    const current = this.state.rules();
    const nextEnabled = rule.enabled === false;
    const updatedList = (current.ignoredTransferRules ?? []).map((r) =>
      r.id === rule.id ? { ...r, enabled: nextEnabled } : r,
    );

    await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      nextEnabled ? 'Règle intercompte réactivée.' : 'Règle intercompte suspendue.',
    );
  }

  async deleteTransferRule(id: string): Promise<void> {
    const current = this.state.rules();
    const updatedList = (current.ignoredTransferRules ?? []).filter((r) => r.id !== id);
    await this.state.updateRulesAndRecategorize(
      { ...current, ignoredTransferRules: updatedList },
      'Règle intercompte supprimée.',
    );
    if (this.editingTransferId() === id) {
      this.cancelEditTransfer();
    }
  }

  countMatchesForRule(rule: IgnoredTransferRule): number {
    return this.state
      .transactions()
      .filter((tx) => this.engine.matchesIgnoredTransferRule(tx, rule)).length;
  }

  // --- Export / Import JSON ---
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

  private normalizeIfIban(raw: string): string {
    const compact = normalizeIban(raw);
    if (/^[A-Z]{2}\d{2}[A-Z0-9]{10,30}$/.test(compact)) {
      return compact;
    }
    return raw.trim();
  }
}
