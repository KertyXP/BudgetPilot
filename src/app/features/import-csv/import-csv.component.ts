import { Component, OnInit, computed, inject, signal } from '@angular/core';
import { CurrencyPipe, DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { RouterLink } from '@angular/router';
import Papa from 'papaparse';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../core/services/categorization-engine.service';
import { CsvImportService, ParsedCsvFileResult } from '../../core/services/csv-import.service';
import { GoogleDriveService } from '../../core/drive/google-drive.service';
import { ToastService } from '../../core/services/toast.service';
import {
  CATEGORY_COLOR_PALETTE,
  DriveFileMetadata,
  FileTag,
  Transaction,
  UNCATEGORIZED_ID,
  compareTransactionsByDateDesc,
} from '../../models';

interface FilePreviewModalState {
  title: string;
  fileId?: string;
  tag?: FileTag | null;
  rawText: string;
  isLoading: boolean;
  error?: string;
}

@Component({
  selector: 'app-import-csv',
  standalone: true,
  imports: [CurrencyPipe, DatePipe, FormsModule, RouterLink],
  template: `
    <div class="space-y-6">
      <div>
        <h1 class="text-2xl font-bold text-slate-900 dark:text-white">Import CSV BNP Paribas Fortis</h1>
        <p class="mt-1 text-sm text-slate-600 dark:text-slate-400">
          Déposez un ou plusieurs exports CSV (séparateur <code class="font-mono">;</code>, UTF-8 ou
          ISO-8859-1). Les doublons sont automatiquement détectés par compte et numéro de séquence,
          puis chaque fichier brut est archivé dans <code class="font-mono">exports_bruts/</code>.
        </p>
      </div>

      <!-- Zone Drag & Drop -->
      <div
        (dragover)="onDragOver($event)"
        (dragleave)="isDragging.set(false)"
        (drop)="onDrop($event)"
        class="relative flex flex-col items-center justify-center rounded-2xl border-2 border-dashed p-8 text-center transition sm:p-12"
        [class]="
          isDragging()
            ? 'border-indigo-500 bg-indigo-50/70 dark:bg-indigo-950/40'
            : 'border-slate-300 bg-white hover:border-indigo-400 dark:border-slate-700 dark:bg-slate-900'
        "
      >
        <div
          class="flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-50 text-indigo-600 dark:bg-indigo-950 dark:text-indigo-400"
        >
          <svg class="h-7 w-7" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
            <path
              stroke-linecap="round"
              stroke-linejoin="round"
              d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5"
            />
          </svg>
        </div>

        <h2 class="mt-4 text-base font-semibold text-slate-900 dark:text-white">
          Glissez-déposez vos fichiers CSV ici
        </h2>
        <p class="mt-1 text-xs text-slate-500 dark:text-slate-400">
          Formats supportés : exports BNP Paribas Fortis Belgique (FR / NL / EN)
        </p>

        <label
          class="mt-5 inline-flex cursor-pointer items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2.5 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500"
        >
          Choisir des fichiers CSV
          <input
            type="file"
            accept=".csv,text/csv"
            multiple
            (change)="onFileInputChange($event)"
            class="hidden"
          />
        </label>
      </div>

      <!-- Résultat après validation -->
      @if (lastImportSummary(); as summary) {
        <div
          class="flex flex-col gap-4 rounded-2xl border border-emerald-200 bg-emerald-50/80 p-5 dark:border-emerald-800/60 dark:bg-emerald-950/40 sm:flex-row sm:items-center sm:justify-between"
        >
          <div>
            <p class="text-sm font-semibold text-emerald-900 dark:text-emerald-200">
              Import synchronisé sur Google Drive
            </p>
            <p class="mt-0.5 text-sm text-emerald-800 dark:text-emerald-300">
              <strong>{{ summary.imported }}</strong> nouvelle(s) transaction(s) importée(s),
              <strong>{{ summary.duplicates }}</strong> doublon(s) ignoré(s)@if (summary.enriched) {,
              <strong>{{ summary.enriched }}</strong> transaction(s) enrichie(s) (compte / fichier)}.
            </p>
          </div>
          <div class="flex flex-wrap gap-2">
            <a
              routerLink="/transactions"
              [queryParams]="{ category: 'uncategorized' }"
              class="rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
            >
              Catégoriser ({{ state.uncategorizedCount() }})
            </a>
            <a
              routerLink="/dashboard"
              class="rounded-xl border border-emerald-300 bg-white px-4 py-2 text-xs font-semibold text-emerald-800 hover:bg-emerald-50 dark:border-emerald-700 dark:bg-slate-900 dark:text-emerald-200"
            >
              Voir le tableau de bord
            </a>
          </div>
        </div>
      }

      <!-- Prévisualisation avant validation -->
      @if (parsedResults().length > 0) {
        <div
          class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 shadow-xs dark:border-slate-800 dark:bg-slate-900"
        >
          <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div>
              <h2 class="text-lg font-semibold text-slate-900 dark:text-white">
                Prévisualisation avant import
              </h2>
              <p class="text-xs text-slate-500 dark:text-slate-400">
                {{ parsedResults().length }} fichier(s) analysé(s) ·
                <strong class="text-emerald-600 dark:text-emerald-400">
                  {{ totalNewTransactions().length }} nouvelle(s)
                </strong>
                ·
                <strong class="text-amber-600 dark:text-amber-400">
                  {{ totalDuplicates() }} doublon(s) ignoré(s)
                </strong>
              </p>
            </div>

            <div class="flex flex-wrap gap-2">
              <button
                type="button"
                (click)="clearPreview()"
                class="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
              >
                Annuler
              </button>
              <button
                type="button"
                (click)="confirmImport()"
                [disabled]="
                  state.isSaving() ||
                  (totalNewTransactions().length === 0 && state.legacyMetadataMissingCount() === 0)
                "
                class="inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-5 py-2 text-sm font-semibold text-white shadow-sm hover:bg-indigo-500 disabled:opacity-50"
              >
                @if (state.isSaving()) {
                  <span class="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white"></span>
                  Sauvegarde sur Drive…
                } @else if (totalNewTransactions().length === 0) {
                  Mettre à jour les métadonnées
                } @else {
                  Importer {{ totalNewTransactions().length }} transaction(s)
                }
              </button>
            </div>
          </div>

          <!-- Détail par fichier -->
          <div class="grid grid-cols-1 gap-3 md:grid-cols-2">
            @for (res of parsedResults(); track res.fileName) {
              <div class="rounded-xl border border-slate-200 p-3.5 text-xs dark:border-slate-800">
                <div class="flex items-center justify-between gap-2">
                  <span class="truncate font-semibold text-slate-900 dark:text-white">
                    {{ res.fileName }}
                  </span>
                  <div class="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      (click)="openLocalPreview(res)"
                      title="Voir le contenu du fichier"
                      class="inline-flex items-center gap-1 rounded-md border border-slate-200 px-2 py-0.5 text-[11px] font-medium text-slate-600 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-300 dark:hover:bg-slate-800"
                    >
                      <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                        <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                        <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                      </svg>
                      Voir
                    </button>
                    <span
                      class="rounded-md bg-slate-100 px-2 py-0.5 font-mono text-[11px] text-slate-600 dark:bg-slate-800 dark:text-slate-300"
                    >
                      {{ res.detectedEncoding }}
                    </span>
                  </div>
                </div>
                <div class="mt-2 flex flex-wrap items-center justify-between gap-2">
                  <div class="flex flex-wrap gap-3 text-slate-600 dark:text-slate-400">
                    <span>Lues : {{ res.parsedTransactions.length }}</span>
                    <span class="font-medium text-emerald-600 dark:text-emerald-400">
                      Nouvelles : {{ res.newTransactions.length }}
                    </span>
                    <span class="font-medium text-amber-600 dark:text-amber-400">
                      Doublons : {{ res.duplicateCount }}
                    </span>
                  </div>

                  <!-- Sélecteur de tag avant import -->
                  @if (state.fileTags().length > 0) {
                    <div class="flex items-center gap-1.5">
                      @if (getPendingTag(res.fileName); as pendingTag) {
                        <span
                          class="h-2.5 w-2.5 shrink-0 rounded-full"
                          [style.background-color]="pendingTag.color"
                        ></span>
                      }
                      <select
                        [ngModel]="pendingFileTags()[res.fileName] ?? ''"
                        (ngModelChange)="setPendingFileTag(res.fileName, $event)"
                        aria-label="Tag du fichier"
                        class="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-700 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-200"
                      >
                        <option value="">Sans tag</option>
                        @for (tag of state.fileTags(); track tag.id) {
                          <option [value]="tag.id">{{ tag.name }}</option>
                        }
                      </select>
                    </div>
                  }
                </div>
                @if (res.warnings.length > 0) {
                  <ul class="mt-2 space-y-0.5 text-amber-700 dark:text-amber-300">
                    @for (w of res.warnings; track w) {
                      <li>• {{ w }}</li>
                    }
                  </ul>
                }
              </div>
            }
          </div>

          <!-- Table d'aperçu des nouvelles transactions -->
          @if (previewTransactions().length > 0) {
            <div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
              <table class="min-w-full divide-y divide-slate-200 text-left text-xs dark:divide-slate-800">
                <thead class="bg-slate-50 text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  <tr>
                    <th class="px-3 py-2.5 font-semibold">Date</th>
                    <th class="px-3 py-2.5 font-semibold">Contrepartie / Commerçant</th>
                    <th class="px-3 py-2.5 font-semibold">Catégorie prévue</th>
                    <th class="px-3 py-2.5 text-right font-semibold">Montant</th>
                  </tr>
                </thead>
                <tbody class="divide-y divide-slate-100 dark:divide-slate-800/70">
                  @for (tx of previewTransactions().slice(0, 40); track tx.id) {
                    <tr class="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                      <td class="whitespace-nowrap px-3 py-2 font-mono text-slate-600 dark:text-slate-300">
                        {{ tx.date }}
                      </td>
                      <td class="max-w-xs px-3 py-2">
                        <p class="truncate font-medium text-slate-900 dark:text-white">
                          {{ tx.merchantName || tx.counterpartyName }}
                        </p>
                        <p class="truncate text-[11px] text-slate-500 dark:text-slate-400">
                          {{ tx.details }}
                        </p>
                      </td>
                      <td class="whitespace-nowrap px-3 py-2">
                        @if (tx.ignoredTransfer) {
                          <span
                            class="inline-flex rounded-full bg-slate-200 px-2.5 py-0.5 text-[11px] font-medium text-slate-700 dark:bg-slate-700 dark:text-slate-200"
                          >
                            Transfert ignoré
                          </span>
                        } @else if (categoryOf(tx.categoryId); as cat) {
                          <span
                            class="inline-flex items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                            [style.background-color]="cat.color + '1a'"
                            [style.color]="cat.color"
                          >
                            <span
                              class="h-1.5 w-1.5 rounded-full"
                              [style.background-color]="cat.color"
                            ></span>
                            {{ state.getCategoryFullLabel(tx.categoryId) }}
                          </span>
                        } @else {
                          <span
                            class="inline-flex rounded-full bg-amber-100 px-2.5 py-0.5 text-[11px] font-medium text-amber-800 dark:bg-amber-950 dark:text-amber-300"
                          >
                            Non catégorisé
                          </span>
                        }
                      </td>
                      <td
                        class="whitespace-nowrap px-3 py-2 text-right font-semibold tabular-nums"
                        [class]="
                          tx.amount >= 0
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : 'text-slate-900 dark:text-white'
                        "
                      >
                        {{ tx.amount | currency: tx.currency : 'symbol' : '1.2-2' }}
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
              @if (previewTransactions().length > 40) {
                <div class="bg-slate-50 px-3 py-2 text-center text-xs text-slate-500 dark:bg-slate-800/60 dark:text-slate-400">
                  Affichage limité aux 40 premières nouvelles transactions sur
                  {{ previewTransactions().length }}.
                </div>
              }
            </div>
          }
        </div>
      }

      <!-- Historique des archives exports_bruts/ + catégorisation par tags -->
      <div class="space-y-4 rounded-2xl border border-slate-200 bg-white p-5 dark:border-slate-800 dark:bg-slate-900">
        <div class="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <h2 class="text-base font-semibold text-slate-900 dark:text-white">
              Archives CSV dans <code class="font-mono text-xs">exports_bruts/</code>
            </h2>
            <p class="text-xs text-slate-500 dark:text-slate-400">
              Fichiers bruts conservés sur votre Google Drive — catégorisez-les par tag et consultez
              leur contenu en un clic.
            </p>
          </div>
          <div class="flex flex-wrap items-center gap-2">
            @if (rawArchives().length > 0) {
              <button
                type="button"
                (click)="syncAllArchives()"
                [disabled]="state.isSaving() || isSyncingArchives()"
                title="Reconstruire proprement les transactions, comptes et tags depuis toutes les archives CSV (supprime les doublons corrompus et importe les opérations manquantes)"
                class="inline-flex items-center gap-1.5 rounded-lg border border-indigo-200 bg-indigo-50/70 px-3 py-1.5 text-xs font-semibold text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
              >
                @if (isSyncingArchives()) {
                  Réparation en cours…
                } @else {
                  Réparer & synchroniser
                }
              </button>
            }
            <button
              type="button"
              (click)="showTagCreator.set(!showTagCreator())"
              class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
            >
              <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M12 4.5v15m7.5-7.5h-15" />
              </svg>
              Nouveau tag
            </button>
            <button
              type="button"
              (click)="loadRawArchives()"
              class="rounded-lg px-2.5 py-1.5 text-xs font-medium text-indigo-600 hover:bg-indigo-50 dark:text-indigo-400 dark:hover:bg-indigo-950/40"
            >
              Actualiser
            </button>
          </div>
        </div>

        <!-- Bannière d'alerte : doublons corrompus ou anciennes transactions sans lien compte/fichier -->
        @if ((state.legacyMetadataMissingCount() > 0 || state.suspectedDuplicateCount() > 0) && rawArchives().length > 0) {
          <div
            class="flex flex-col gap-3 rounded-xl border border-amber-200 bg-amber-50/80 p-3.5 text-xs dark:border-amber-900/60 dark:bg-amber-950/30 sm:flex-row sm:items-center sm:justify-between"
          >
            <div class="text-amber-900 dark:text-amber-200">
              <p class="font-semibold">
                @if (state.suspectedDuplicateCount() > 0) {
                  {{ state.suspectedDuplicateCount() }} doublon(s) corrompu(s) détecté(s)
                }
                @if (state.suspectedDuplicateCount() > 0 && state.legacyMetadataMissingCount() > 0) {
                  ·
                }
                @if (state.legacyMetadataMissingCount() > 0) {
                  {{ state.legacyMetadataMissingCount() }} transaction(s) sans lien compte / fichier
                }
              </p>
              <p class="mt-0.5 text-amber-800/90 dark:text-amber-300/90">
                Cliquez sur <strong>Réparer & synchroniser</strong> pour reconstruire proprement les
                transactions depuis vos archives CSV (supprime les doublons corrompus, importe les
                opérations manquantes comme les salaires, corrige les tags et conserve vos catégories manuelles).
              </p>
            </div>
            <button
              type="button"
              (click)="syncAllArchives()"
              [disabled]="state.isSaving() || isSyncingArchives()"
              class="shrink-0 rounded-xl bg-amber-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-amber-500 disabled:opacity-50"
            >
              @if (isSyncingArchives()) {
                Réparation…
              } @else {
                Réparer & synchroniser
              }
            </button>
          </div>
        }

        <!-- Formulaire rapide de création de tag -->
        @if (showTagCreator()) {
          <form
            (ngSubmit)="createTag()"
            class="flex flex-col gap-3 rounded-xl border border-slate-200 bg-slate-50/70 p-3.5 dark:border-slate-800 dark:bg-slate-950/50 sm:flex-row sm:items-center"
          >
            <input
              type="text"
              [(ngModel)]="newTagName"
              name="newTagName"
              placeholder="Nom du tag (ex : Compte commun, Compte perso…)"
              maxlength="40"
              class="flex-1 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
            />

            <div class="flex flex-wrap items-center gap-1.5">
              @for (color of tagPalette; track color) {
                <button
                  type="button"
                  (click)="newTagColor = color"
                  [style.background-color]="color"
                  [class.ring-2]="newTagColor === color"
                  [class.ring-offset-2]="newTagColor === color"
                  class="h-5 w-5 rounded-full ring-slate-900 transition dark:ring-white dark:ring-offset-slate-950"
                  [title]="color"
                ></button>
              }
              <input
                type="color"
                [(ngModel)]="newTagColor"
                name="newTagColor"
                title="Couleur personnalisée"
                class="h-6 w-6 cursor-pointer rounded border-0 bg-transparent p-0"
              />
            </div>

            <div class="flex items-center gap-2">
              <button
                type="submit"
                [disabled]="!newTagName.trim() || state.isSaving()"
                class="rounded-lg bg-indigo-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
              >
                Ajouter
              </button>
              <button
                type="button"
                (click)="showTagCreator.set(false)"
                class="rounded-lg px-2.5 py-1.5 text-xs font-medium text-slate-500 hover:text-slate-700 dark:text-slate-400 dark:hover:text-slate-200"
              >
                Fermer
              </button>
            </div>
          </form>
        }

        <!-- Barre de filtres & gestion des tags -->
        @if (state.fileTags().length > 0) {
          <div class="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              (click)="activeTagFilter.set('all')"
              class="rounded-full px-3 py-1 text-xs font-medium transition"
              [class]="
                activeTagFilter() === 'all'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              "
            >
              Tous ({{ rawArchives().length }})
            </button>

            @for (tag of state.fileTags(); track tag.id) {
              <div
                class="inline-flex items-center gap-1 rounded-full pl-2.5 pr-1.5 py-1 text-xs font-medium transition"
                [style.background-color]="
                  activeTagFilter() === tag.id ? tag.color : tag.color + '1a'
                "
                [style.color]="activeTagFilter() === tag.id ? '#ffffff' : tag.color"
              >
                <button
                  type="button"
                  (click)="activeTagFilter.set(activeTagFilter() === tag.id ? 'all' : tag.id)"
                  class="inline-flex items-center gap-1.5"
                >
                  <span
                    class="h-2 w-2 rounded-full"
                    [style.background-color]="activeTagFilter() === tag.id ? '#ffffff' : tag.color"
                  ></span>
                  {{ tag.name }}
                  <span class="opacity-75">({{ countArchivesForTag(tag.id) }})</span>
                </button>
                <button
                  type="button"
                  (click)="deleteTag(tag)"
                  title="Supprimer ce tag"
                  class="ml-0.5 rounded-full p-0.5 opacity-70 hover:opacity-100"
                >
                  <svg class="h-3 w-3" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2.2">
                    <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
                  </svg>
                </button>
              </div>
            }

            <button
              type="button"
              (click)="activeTagFilter.set('untagged')"
              class="rounded-full px-3 py-1 text-xs font-medium transition"
              [class]="
                activeTagFilter() === 'untagged'
                  ? 'bg-slate-900 text-white dark:bg-white dark:text-slate-900'
                  : 'bg-slate-100 text-slate-600 hover:bg-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:hover:bg-slate-700'
              "
            >
              Sans tag ({{ countUntaggedArchives() }})
            </button>
          </div>
        }

        @if (isLoadingArchives()) {
          <p class="text-xs text-slate-500">Chargement des archives…</p>
        } @else if (rawArchives().length === 0) {
          <p class="text-xs text-slate-500 dark:text-slate-400">
            Aucun fichier CSV archivé pour le moment.
          </p>
        } @else if (filteredArchives().length === 0) {
          <p class="text-xs text-slate-500 dark:text-slate-400">
            Aucun fichier archivé ne correspond à ce filtre.
          </p>
        } @else {
          <ul class="divide-y divide-slate-100 text-sm dark:divide-slate-800">
            @for (file of filteredArchives(); track file.id) {
              <li class="flex flex-col gap-2 py-2.5 sm:flex-row sm:items-center sm:justify-between sm:gap-4">
                <div class="flex min-w-0 items-center gap-2.5">
                  @if (getArchiveTag(file.id); as fileTag) {
                    <span
                      class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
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
                  <button
                    type="button"
                    (click)="openArchivePreview(file)"
                    class="truncate text-left font-mono text-xs text-slate-700 hover:text-indigo-600 hover:underline dark:text-slate-300 dark:hover:text-indigo-400"
                    title="Cliquer pour voir le contenu du fichier"
                  >
                    {{ file.name }}
                  </button>
                </div>

                <div class="flex shrink-0 items-center gap-2">
                  @if (state.fileTags().length > 0) {
                    <select
                      [ngModel]="state.importedFileTags()[file.id] ?? ''"
                      (ngModelChange)="assignArchiveTag(file.id, $event)"
                      [disabled]="state.isSaving()"
                      aria-label="Catégoriser le fichier"
                      class="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] text-slate-600 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-950 dark:text-slate-300"
                    >
                      <option value="">Sans tag</option>
                      @for (tag of state.fileTags(); track tag.id) {
                        <option [value]="tag.id">{{ tag.name }}</option>
                      }
                    </select>
                  }

                  <button
                    type="button"
                    (click)="reimportArchive(file)"
                    [disabled]="state.isSaving() || reimportingFileId() === file.id"
                    title="Ré-analyser cette archive pour importer d'éventuelles transactions manquantes"
                    class="inline-flex items-center gap-1 rounded-lg border border-indigo-200 bg-indigo-50/70 px-2.5 py-1 text-xs font-medium text-indigo-700 hover:bg-indigo-100 disabled:opacity-50 dark:border-indigo-900 dark:bg-indigo-950/50 dark:text-indigo-300 dark:hover:bg-indigo-950"
                  >
                    @if (reimportingFileId() === file.id) {
                      Analyse…
                    } @else {
                      Ré-importer
                    }
                  </button>

                  <button
                    type="button"
                    (click)="openArchivePreview(file)"
                    title="Voir le contenu du fichier"
                    class="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:text-slate-200 dark:hover:bg-slate-800"
                  >
                    <svg class="h-3.5 w-3.5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="1.8">
                      <path stroke-linecap="round" stroke-linejoin="round" d="M2.036 12.322a1.012 1.012 0 010-.639C3.423 7.51 7.36 4.5 12 4.5c4.638 0 8.573 3.007 9.963 7.178.07.207.07.431 0 .639C20.577 16.49 16.64 19.5 12 19.5c-4.638 0-8.573-3.007-9.963-7.178z" />
                      <path stroke-linecap="round" stroke-linejoin="round" d="M15 12a3 3 0 11-6 0 3 3 0 016 0z" />
                    </svg>
                    Voir
                  </button>

                  <span class="w-28 text-right text-xs text-slate-500 dark:text-slate-400">
                    {{ file.modifiedTime | date: 'dd/MM/yyyy HH:mm' }}
                  </span>
                </div>
              </li>
            }
          </ul>
        }
      </div>
    </div>

    <!-- Modale d'aperçu rapide du contenu CSV -->
    @if (filePreviewModal(); as modal) {
      <div
        class="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/60 p-4 backdrop-blur-xs"
        (click)="closeFilePreview()"
      >
        <div
          class="flex max-h-[88vh] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl dark:border-slate-800 dark:bg-slate-900"
          (click)="$event.stopPropagation()"
        >
          <!-- En-tête -->
          <div class="flex items-center justify-between gap-4 border-b border-slate-200 px-5 py-3.5 dark:border-slate-800">
            <div class="flex min-w-0 items-center gap-2.5">
              @if (modal.tag; as tag) {
                <span
                  class="inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-0.5 text-[11px] font-medium"
                  [style.background-color]="tag.color + '1a'"
                  [style.color]="tag.color"
                >
                  <span
                    class="h-1.5 w-1.5 rounded-full"
                    [style.background-color]="tag.color"
                  ></span>
                  {{ tag.name }}
                </span>
              }
              <h3 class="truncate font-mono text-sm font-semibold text-slate-900 dark:text-white">
                {{ modal.title }}
              </h3>
              @if (!modal.isLoading && !modal.error) {
                <span class="shrink-0 text-xs text-slate-500 dark:text-slate-400">
                  ({{ modalParsedTable().rows.length }} ligne(s))
                </span>
              }
            </div>

            <button
              type="button"
              (click)="closeFilePreview()"
              class="rounded-lg p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-600 dark:hover:bg-slate-800 dark:hover:text-slate-200"
              aria-label="Fermer"
            >
              <svg class="h-5 w-5" fill="none" viewBox="0 0 24 24" stroke="currentColor" stroke-width="2">
                <path stroke-linecap="round" stroke-linejoin="round" d="M6 18L18 6M6 6l12 12" />
              </svg>
            </button>
          </div>

          <!-- Barre d'outils -->
          @if (!modal.isLoading && !modal.error) {
            <div class="flex flex-wrap items-center justify-between gap-3 border-b border-slate-100 bg-slate-50/70 px-5 py-2.5 dark:border-slate-800 dark:bg-slate-950/40">
              <div class="flex items-center gap-2">
                <div class="inline-flex rounded-lg border border-slate-200 bg-white p-0.5 text-xs dark:border-slate-700 dark:bg-slate-900">
                  <button
                    type="button"
                    (click)="previewViewMode.set('table')"
                    class="rounded-md px-2.5 py-1 font-medium transition"
                    [class]="
                      previewViewMode() === 'table'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    "
                  >
                    Tableau
                  </button>
                  <button
                    type="button"
                    (click)="previewViewMode.set('raw')"
                    class="rounded-md px-2.5 py-1 font-medium transition"
                    [class]="
                      previewViewMode() === 'raw'
                        ? 'bg-indigo-600 text-white'
                        : 'text-slate-600 hover:text-slate-900 dark:text-slate-300'
                    "
                  >
                    Texte brut
                  </button>
                </div>

                @if (previewViewMode() === 'table') {
                  <input
                    type="search"
                    [ngModel]="previewSearch()"
                    (ngModelChange)="previewSearch.set($event); previewRowLimit.set(200)"
                    placeholder="Filtrer dans le fichier (ex : NSI, montant, date…)"
                    class="w-64 rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs text-slate-900 focus:border-indigo-500 focus:outline-none dark:border-slate-700 dark:bg-slate-900 dark:text-white"
                  />
                }
              </div>

              <button
                type="button"
                (click)="copyPreviewContent()"
                class="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 dark:border-slate-700 dark:bg-slate-900 dark:text-slate-200 dark:hover:bg-slate-800"
              >
                Copier le CSV
              </button>
            </div>
          }

          <!-- Corps -->
          <div class="flex-1 overflow-auto p-4">
            @if (modal.isLoading) {
              <div class="flex items-center justify-center gap-3 py-16 text-sm text-slate-500">
                <span class="h-5 w-5 animate-spin rounded-full border-2 border-indigo-500/30 border-t-indigo-600"></span>
                Téléchargement du fichier depuis Google Drive…
              </div>
            } @else if (modal.error) {
              <div class="rounded-xl border border-rose-200 bg-rose-50 p-4 text-sm text-rose-700 dark:border-rose-900 dark:bg-rose-950/40 dark:text-rose-300">
                {{ modal.error }}
              </div>
            } @else if (previewViewMode() === 'table') {
              @if (modalFilteredRows().length === 0) {
                <p class="py-10 text-center text-xs text-slate-500">
                  Aucune ligne ne correspond à « {{ previewSearch() }} ».
                </p>
              } @else {
                <div class="overflow-x-auto rounded-xl border border-slate-200 dark:border-slate-800">
                  <table class="min-w-full divide-y divide-slate-200 text-left text-[11px] dark:divide-slate-800">
                    <thead class="sticky top-0 bg-slate-50 text-slate-600 dark:bg-slate-800 dark:text-slate-300">
                      <tr>
                        <th class="px-2.5 py-2 font-semibold text-slate-400">#</th>
                        @for (header of modalParsedTable().headers; track $index) {
                          <th class="whitespace-nowrap px-2.5 py-2 font-semibold">{{ header }}</th>
                        }
                      </tr>
                    </thead>
                    <tbody class="divide-y divide-slate-100 dark:divide-slate-800/70">
                      @for (row of modalFilteredRows().slice(0, previewRowLimit()); track $index) {
                        <tr class="hover:bg-slate-50 dark:hover:bg-slate-800/40">
                          <td class="whitespace-nowrap px-2.5 py-1.5 font-mono text-slate-400">
                            {{ row.lineNumber }}
                          </td>
                          @for (cell of row.cells; track $index) {
                            <td class="max-w-xs truncate px-2.5 py-1.5 text-slate-700 dark:text-slate-300" [title]="cell">
                              {{ cell }}
                            </td>
                          }
                        </tr>
                      }
                    </tbody>
                  </table>
                </div>

                @if (modalFilteredRows().length > previewRowLimit()) {
                  <div class="mt-3 flex items-center justify-center gap-3 text-xs text-slate-500">
                    <span>
                      Affichage de {{ previewRowLimit() }} lignes sur {{ modalFilteredRows().length }}.
                    </span>
                    <button
                      type="button"
                      (click)="previewRowLimit.set(modalFilteredRows().length)"
                      class="font-semibold text-indigo-600 hover:underline dark:text-indigo-400"
                    >
                      Tout afficher
                    </button>
                  </div>
                }
              }
            } @else {
              <pre class="overflow-x-auto rounded-xl border border-slate-200 bg-slate-50 p-4 font-mono text-[11px] leading-relaxed text-slate-800 dark:border-slate-800 dark:bg-slate-950 dark:text-slate-200">{{ modal.rawText }}</pre>
            }
          </div>
        </div>
      </div>
    }
  `,
})
export class ImportCsvComponent implements OnInit {
  readonly state = inject(BudgetStateService);
  private readonly csvImport = inject(CsvImportService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly drive = inject(GoogleDriveService);
  private readonly toast = inject(ToastService);

  readonly tagPalette = CATEGORY_COLOR_PALETTE.slice(0, 10);

  readonly isDragging = signal(false);
  readonly parsedResults = signal<ParsedCsvFileResult[]>([]);
  readonly pendingFileTags = signal<Record<string, string>>({});
  readonly lastImportSummary = signal<{ imported: number; duplicates: number; enriched?: number } | null>(null);
  readonly rawArchives = signal<DriveFileMetadata[]>([]);
  readonly isLoadingArchives = signal(false);
  readonly reimportingFileId = signal<string | null>(null);
  readonly isSyncingArchives = signal(false);

  readonly showTagCreator = signal(false);
  readonly activeTagFilter = signal<string>('all');
  newTagName = '';
  newTagColor = '#6366f1';

  readonly filePreviewModal = signal<FilePreviewModalState | null>(null);
  readonly previewViewMode = signal<'table' | 'raw'>('table');
  readonly previewSearch = signal('');
  readonly previewRowLimit = signal(200);
  private readonly rawContentCache = new Map<string, string>();

  readonly fileTagMap = computed(() => {
    const map = new Map<string, FileTag>();
    for (const tag of this.state.fileTags()) {
      map.set(tag.id, tag);
    }
    return map;
  });

  readonly filteredArchives = computed(() => {
    const filter = this.activeTagFilter();
    const mapping = this.state.importedFileTags();
    const tagMap = this.fileTagMap();

    if (filter === 'all') {
      return this.rawArchives();
    }
    if (filter === 'untagged') {
      return this.rawArchives().filter((f) => {
        const tagId = mapping[f.id];
        return !tagId || !tagMap.has(tagId);
      });
    }
    return this.rawArchives().filter((f) => mapping[f.id] === filter);
  });

  readonly totalNewTransactions = computed<Transaction[]>(() => {
    const seen = new Set<string>();
    const list: Transaction[] = [];
    for (const res of this.parsedResults()) {
      for (const tx of res.newTransactions) {
        if (!seen.has(tx.id)) {
          seen.add(tx.id);
          list.push(tx);
        }
      }
    }
    return list;
  });

  readonly previewTransactions = computed<Transaction[]>(() =>
    this.engine
      .categorizeAll(this.totalNewTransactions(), this.state.rules())
      .sort(compareTransactionsByDateDesc),
  );

  readonly totalDuplicates = computed(() => {
    const sumFileDuplicates = this.parsedResults().reduce((acc, r) => acc + r.duplicateCount, 0);
    const sumFileNew = this.parsedResults().reduce((acc, r) => acc + r.newTransactions.length, 0);
    const crossFileDuplicates = sumFileNew - this.totalNewTransactions().length;
    return sumFileDuplicates + Math.max(0, crossFileDuplicates);
  });

  readonly modalParsedTable = computed(() => {
    const modal = this.filePreviewModal();
    if (!modal || modal.isLoading || modal.error || !modal.rawText) {
      return { headers: [] as string[], rows: [] as { lineNumber: number; cells: string[] }[] };
    }
    const cleaned = modal.rawText.replace(/^\uFEFF/, '').trim();
    const firstLine = cleaned.split(/\r?\n/, 1)[0] ?? '';
    const delimiter =
      (firstLine.match(/;/g) ?? []).length >= (firstLine.match(/,/g) ?? []).length ? ';' : ',';

    const parsed = Papa.parse<string[]>(cleaned, {
      header: false,
      delimiter,
      skipEmptyLines: 'greedy',
    });

    const data = parsed.data ?? [];
    if (data.length === 0) {
      return { headers: [] as string[], rows: [] as { lineNumber: number; cells: string[] }[] };
    }

    const headers = data[0].map((h) => h.trim());
    const rows = data.slice(1).map((cells, idx) => ({
      lineNumber: idx + 2,
      cells,
    }));
    return { headers, rows };
  });

  readonly modalFilteredRows = computed(() => {
    const table = this.modalParsedTable();
    const query = this.previewSearch().trim().toLowerCase();
    if (!query) return table.rows;
    return table.rows.filter((row) => row.cells.some((c) => c.toLowerCase().includes(query)));
  });

  async ngOnInit(): Promise<void> {
    await this.loadRawArchives();
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    this.isDragging.set(true);
  }

  async onDrop(event: DragEvent): Promise<void> {
    event.preventDefault();
    this.isDragging.set(false);
    const files = event.dataTransfer?.files;
    if (files && files.length > 0) {
      await this.processFiles(Array.from(files));
    }
  }

  async onFileInputChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files.length > 0) {
      await this.processFiles(Array.from(input.files));
      input.value = '';
    }
  }

  private async processFiles(files: File[]): Promise<void> {
    this.lastImportSummary.set(null);
    const existingTransactions = this.state.transactions();
    const results: ParsedCsvFileResult[] = [];

    for (const file of files) {
      try {
        const res = await this.csvImport.parseFortisCsvFile(file, existingTransactions);
        results.push(res);
      } catch (err) {
        const msg = err instanceof Error ? err.message : `Erreur de lecture sur ${file.name}`;
        this.toast.error('Fichier CSV non reconnu', msg);
      }
    }

    if (results.length > 0) {
      this.parsedResults.set(results);
      this.pendingFileTags.set({});
    }
  }

  setPendingFileTag(fileName: string, tagId: string): void {
    this.pendingFileTags.update((prev) => {
      const next = { ...prev };
      if (tagId) {
        next[fileName] = tagId;
      } else {
        delete next[fileName];
      }
      return next;
    });
  }

  getPendingTag(fileName: string): FileTag | null {
    const tagId = this.pendingFileTags()[fileName];
    return tagId ? (this.fileTagMap().get(tagId) ?? null) : null;
  }

  async confirmImport(): Promise<void> {
    const newTxs = this.totalNewTransactions();
    const allParsed = this.parsedResults().flatMap((r) => r.parsedTransactions);
    const pendingTags = this.pendingFileTags();
    const rawFiles = this.parsedResults().map((r) => ({
      fileName: r.fileName,
      rawText: r.rawText,
      tagId: pendingTags[r.fileName] || undefined,
      accountIbans: Array.from(
        new Set(r.parsedTransactions.map((tx) => tx.accountIban).filter((v): v is string => Boolean(v))),
      ),
      transactionIds: r.parsedTransactions.map((tx) => tx.id),
    }));

    const result = await this.state.commitImportedTransactions(
      newTxs,
      rawFiles,
      this.totalDuplicates(),
      false,
      allParsed,
    );

    if (result) {
      this.lastImportSummary.set(result);
      this.parsedResults.set([]);
      this.pendingFileTags.set({});
      await this.loadRawArchives();
    }
  }

  async reimportArchive(file: DriveFileMetadata): Promise<void> {
    this.reimportingFileId.set(file.id);
    try {
      let text = this.rawContentCache.get(file.id);
      if (text === undefined) {
        text = await this.drive.downloadFileText(file.id);
        this.rawContentCache.set(file.id, text);
      }

      const parsed = await this.csvImport.parseFortisCsvText(
        text,
        file.name,
        'UTF-8',
        this.state.transactions(),
      );

      const existingTagId = this.state.importedFileTags()[file.id];
      const accountIbans = Array.from(
        new Set(
          parsed.parsedTransactions
            .map((tx) => tx.accountIban)
            .filter((v): v is string => Boolean(v)),
        ),
      );

      const result = await this.state.commitImportedTransactions(
        parsed.newTransactions,
        [
          {
            fileName: file.name,
            rawText: parsed.rawText,
            tagId: existingTagId,
            archiveFileId: file.id,
            accountIbans,
            transactionIds: parsed.parsedTransactions.map((tx) => tx.id),
          },
        ],
        parsed.duplicateCount,
        false,
        parsed.parsedTransactions,
      );

      if (result) {
        if (result.imported === 0 && result.enriched === 0) {
          this.toast.info(
            'Déjà à jour',
            `Toutes les transactions de « ${file.name} » (${result.duplicates}) sont déjà importées et liées.`,
          );
        } else {
          this.lastImportSummary.set(result);
        }
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : `Impossible de ré-importer « ${file.name} ».`;
      this.toast.error('Échec du ré-import', msg);
    } finally {
      this.reimportingFileId.set(null);
    }
  }

  async syncAllArchives(): Promise<void> {
    const archives = this.rawArchives();
    if (archives.length === 0) return;

    this.isSyncingArchives.set(true);
    try {
      const parsedArchives: {
        archiveFileId: string;
        fileName: string;
        tagId?: string;
        transactions: Transaction[];
      }[] = [];
      let skippedErrors = 0;

      for (const file of archives) {
        try {
          let text = this.rawContentCache.get(file.id);
          if (text === undefined) {
            text = await this.drive.downloadFileText(file.id);
            this.rawContentCache.set(file.id, text);
          }

          // Parse l'archive en entier (sans filtrage par l'existant potentiellement corrompu)
          const parsed = await this.csvImport.parseFortisCsvText(
            text,
            file.name,
            'UTF-8',
            new Set<string>(),
          );

          parsedArchives.push({
            archiveFileId: file.id,
            fileName: file.name,
            tagId: this.state.importedFileTags()[file.id],
            transactions: parsed.newTransactions,
          });
        } catch (fileErr) {
          skippedErrors++;
          const detail = fileErr instanceof Error ? fileErr.message : 'erreur de lecture';
          this.toast.error(`Archive ignorée : ${file.name}`, detail);
        }
      }

      if (parsedArchives.length === 0) {
        if (skippedErrors === 0) {
          this.toast.info('Synchronisation', 'Aucune archive CSV à synchroniser.');
        }
        return;
      }

      const result = await this.state.rebuildTransactionsFromArchives(parsedArchives);
      if (result) {
        this.lastImportSummary.set({
          imported: result.added,
          duplicates: result.removedDuplicates,
          enriched: result.total,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Échec de synchronisation des archives CSV.';
      this.toast.error('Synchronisation échouée', msg);
    } finally {
      this.isSyncingArchives.set(false);
    }
  }

  clearPreview(): void {
    this.parsedResults.set([]);
    this.pendingFileTags.set({});
  }

  async loadRawArchives(): Promise<void> {
    const folderId = this.state.projectFiles()?.rawExportsFolderId;
    if (!folderId) return;
    this.isLoadingArchives.set(true);
    try {
      const files = await this.drive.listRawExports(folderId);
      this.rawArchives.set(files);
    } catch {
      // ignore non-critical archive list failure
    } finally {
      this.isLoadingArchives.set(false);
    }
  }

  async createTag(): Promise<void> {
    const name = this.newTagName.trim();
    if (!name) return;

    const currentTags = this.state.fileTags();
    if (currentTags.some((t) => t.name.toLowerCase() === name.toLowerCase())) {
      this.toast.error('Tag existant', `Un tag nommé « ${name} » existe déjà.`);
      return;
    }

    const newTag: FileTag = {
      id: this.state.generateId('ftag'),
      name,
      color: this.newTagColor || '#6366f1',
    };

    const ok = await this.state.updateFileTags(
      [...currentTags, newTag],
      { ...this.state.importedFileTags() },
      { ...this.state.accountFileTags() },
      `Tag « ${name} » créé.`,
    );
    if (ok) {
      this.newTagName = '';
      this.showTagCreator.set(false);
    }
  }

  async deleteTag(tag: FileTag): Promise<void> {
    const remainingTags = this.state.fileTags().filter((t) => t.id !== tag.id);
    const cleanedFileMap: Record<string, string> = {};
    for (const [fileId, tagId] of Object.entries(this.state.importedFileTags())) {
      if (tagId !== tag.id) {
        cleanedFileMap[fileId] = tagId;
      }
    }
    const cleanedAccountMap: Record<string, string> = {};
    for (const [iban, tagId] of Object.entries(this.state.accountFileTags())) {
      if (tagId !== tag.id) {
        cleanedAccountMap[iban] = tagId;
      }
    }

    const ok = await this.state.updateFileTags(
      remainingTags,
      cleanedFileMap,
      cleanedAccountMap,
      `Tag « ${tag.name} » supprimé.`,
    );
    if (ok && this.activeTagFilter() === tag.id) {
      this.activeTagFilter.set('all');
    }
  }

  async assignArchiveTag(fileId: string, tagId: string): Promise<void> {
    const updatedMap: Record<string, string> = { ...this.state.importedFileTags() };
    const updatedAccountMap: Record<string, string> = { ...this.state.accountFileTags() };
    const previousTagId = updatedMap[fileId];

    if (tagId) {
      updatedMap[fileId] = tagId;
    } else {
      delete updatedMap[fileId];
    }

    // Associe aussi l'IBAN du compte contenu dans cette archive pour afficher le tag
    // dans Pareto et Transactions même sur les transactions déjà importées.
    try {
      let text = this.rawContentCache.get(fileId);
      if (text === undefined) {
        text = await this.drive.downloadFileText(fileId);
        this.rawContentCache.set(fileId, text);
      }
      const ibans = this.csvImport.extractAccountIbansFromCsvText(text);
      for (const iban of ibans) {
        if (tagId) {
          updatedAccountMap[iban] = tagId;
        } else if (updatedAccountMap[iban] === previousTagId) {
          delete updatedAccountMap[iban];
        }
      }
    } catch {
      // Non bloquant : l'association directe par fileId reste sauvegardée
    }

    await this.state.updateFileTags(this.state.fileTags(), updatedMap, updatedAccountMap);
  }

  getArchiveTag(fileId: string): FileTag | null {
    const tagId = this.state.importedFileTags()[fileId];
    return tagId ? (this.fileTagMap().get(tagId) ?? null) : null;
  }

  countArchivesForTag(tagId: string): number {
    const mapping = this.state.importedFileTags();
    return this.rawArchives().filter((f) => mapping[f.id] === tagId).length;
  }

  countUntaggedArchives(): number {
    const mapping = this.state.importedFileTags();
    const tagMap = this.fileTagMap();
    return this.rawArchives().filter((f) => {
      const tagId = mapping[f.id];
      return !tagId || !tagMap.has(tagId);
    }).length;
  }

  openLocalPreview(res: ParsedCsvFileResult): void {
    this.previewViewMode.set('table');
    this.previewSearch.set('');
    this.previewRowLimit.set(200);
    this.filePreviewModal.set({
      title: res.fileName,
      tag: this.getPendingTag(res.fileName),
      rawText: res.rawText,
      isLoading: false,
    });
  }

  async openArchivePreview(file: DriveFileMetadata): Promise<void> {
    this.previewViewMode.set('table');
    this.previewSearch.set('');
    this.previewRowLimit.set(200);

    const cached = this.rawContentCache.get(file.id);
    if (cached !== undefined) {
      this.filePreviewModal.set({
        title: file.name,
        fileId: file.id,
        tag: this.getArchiveTag(file.id),
        rawText: cached,
        isLoading: false,
      });
      return;
    }

    this.filePreviewModal.set({
      title: file.name,
      fileId: file.id,
      tag: this.getArchiveTag(file.id),
      rawText: '',
      isLoading: true,
    });

    try {
      const text = await this.drive.downloadFileText(file.id);
      this.rawContentCache.set(file.id, text);
      if (this.filePreviewModal()?.fileId === file.id) {
        this.filePreviewModal.set({
          title: file.name,
          fileId: file.id,
          tag: this.getArchiveTag(file.id),
          rawText: text,
          isLoading: false,
        });
      }
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : 'Impossible de télécharger le contenu du fichier.';
      if (this.filePreviewModal()?.fileId === file.id) {
        this.filePreviewModal.set({
          title: file.name,
          fileId: file.id,
          tag: this.getArchiveTag(file.id),
          rawText: '',
          isLoading: false,
          error: msg,
        });
      }
    }
  }

  closeFilePreview(): void {
    this.filePreviewModal.set(null);
  }

  async copyPreviewContent(): Promise<void> {
    const raw = this.filePreviewModal()?.rawText;
    if (!raw) return;
    try {
      await navigator.clipboard.writeText(raw);
      this.toast.success('Copié', 'Le contenu CSV a été copié dans le presse-papiers.');
    } catch {
      this.toast.error('Copie impossible', 'Votre navigateur a bloqué l’accès au presse-papiers.');
    }
  }

  categoryOf(categoryId?: string) {
    if (!categoryId || categoryId === UNCATEGORIZED_ID) return null;
    return this.state.categoryMap().get(categoryId) ?? null;
  }
}
