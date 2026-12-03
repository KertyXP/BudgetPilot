import {
  Component,
  HostListener,
  OnInit,
  computed,
  inject,
  input,
  output,
  signal,
} from '@angular/core';
import { FormsModule } from '@angular/forms';
import {
  BatchRuleEntry,
  CategorizationEngineService,
  ProposedRuleDraft,
  normalizeIban,
  toCleanMerchantName,
} from '../../../../core/services/categorization-engine.service';
import { ToastService } from '../../../../core/services/toast.service';
import {
  Category,
  FlatCategoryOption,
  IgnoredTransferRule,
  RulesConfig,
  Transaction,
  getCategoryFullLabel,
} from '../../../../models';
import { ModalDialogComponent } from '../../../../shared/components/modal-dialog/modal-dialog.component';
import {
  RuleBuilderMode,
  RuleModalCategorizeEvent,
  RuleModalInterAccountEvent,
  RuleTargetAction,
  isValidRegex,
} from '../../transactions.models';

@Component({
  selector: 'app-rule-builder-modal',
  standalone: true,
  imports: [FormsModule, ModalDialogComponent],
  templateUrl: './rule-builder-modal.component.html',
})
export class RuleBuilderModalComponent implements OnInit {
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  readonly sourceTransactions = input.required<Transaction[]>();
  readonly allActiveTransactions = input.required<Transaction[]>();
  readonly rules = input.required<RulesConfig>();
  readonly categoryOptions = input.required<FlatCategoryOption[]>();
  readonly categoryMap = input.required<Map<string, Category>>();
  readonly defaultCategoryId = input<string>('');
  readonly defaultSearchText = input<string>('');
  readonly isSaving = input<boolean>(false);

  readonly closed = output<void>();
  readonly categorizeSubmitted = output<RuleModalCategorizeEvent>();
  readonly interAccountSubmitted = output<RuleModalInterAccountEvent>();

  readonly ruleTargetAction = signal<RuleTargetAction>('categorize');
  readonly ruleBuilderMode = signal<RuleBuilderMode>('batch');
  readonly ruleDrafts = signal<ProposedRuleDraft[]>([]);

  modalCategoryId = '';
  singleKwPattern = '';
  singleKwMerchant = '';
  singleKwIsRegex = false;
  clearManualOverridesOnSave = true;

  readonly manualOverrideCount = computed(
    () => this.sourceTransactions().filter((tx) => Boolean(tx.manualOverride)).length,
  );

  ngOnInit(): void {
    const txs = this.sourceTransactions();
    const drafts = this.engine.buildRuleDraftsFromTransactions(txs, this.rules());
    this.ruleDrafts.set(drafts);
    this.ruleTargetAction.set('categorize');
    this.ruleBuilderMode.set('batch');
    this.modalCategoryId = this.defaultCategoryId();

    const activeSearch = this.defaultSearchText().trim();
    if (activeSearch) {
      this.singleKwPattern = activeSearch;
      this.singleKwMerchant = toCleanMerchantName(activeSearch) || activeSearch;
    } else {
      const first = drafts[0];
      this.singleKwPattern = first
        ? first.ruleType === 'iban'
          ? first.sampleLabel
          : first.pattern
        : '';
      this.singleKwMerchant = first?.merchant || '';
    }
    this.singleKwIsRegex = false;
    this.clearManualOverridesOnSave = true;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closed.emit();
  }

  getCategoryLabel(categoryId: string): string {
    return getCategoryFullLabel(categoryId, this.categoryMap());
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
      return this.allActiveTransactions().filter(
        (tx) => normalizeIban(tx.counterpartyIban) === norm,
      ).length;
    }

    return this.allActiveTransactions().filter((tx) =>
      this.engine.matchesKeywordRule(tx, { pattern, isRegex: draft.isRegex }),
    ).length;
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

    if (this.singleKwIsRegex && !isValidRegex(pattern)) {
      return { totalMatches: 0, selectedMatches: 0, invalidRegex: true };
    }

    const rule = { pattern, isRegex: this.singleKwIsRegex };
    const totalMatches = this.allActiveTransactions().filter((tx) =>
      this.engine.matchesKeywordRule(tx, rule),
    ).length;
    const selectedMatches = this.sourceTransactions().filter((tx) =>
      this.engine.matchesKeywordRule(tx, rule),
    ).length;

    return { totalMatches, selectedMatches, invalidRegex: false };
  }

  actionRuleCount(): number {
    if (this.ruleBuilderMode() === 'single_keyword') {
      return this.singleKwPattern.trim() ? 1 : 0;
    }
    return this.ruleDrafts().filter((d) => d.enabled && d.pattern.trim()).length;
  }

  canSubmit(): boolean {
    if (this.ruleTargetAction() === 'categorize' && !this.modalCategoryId) return false;

    if (this.ruleBuilderMode() === 'single_keyword') {
      const stats = this.singleKeywordMatchStats();
      return Boolean(this.singleKwPattern.trim()) && !stats.invalidRegex && stats.totalMatches > 0;
    }

    return this.ruleDrafts().some((d) => d.enabled && d.pattern.trim());
  }

  submit(): void {
    if (!this.canSubmit()) return;

    const entries = this.buildEntries();
    if (!entries || entries.length === 0) return;

    const processedTxIds = this.sourceTransactions().map((tx) => tx.id);

    if (this.ruleTargetAction() === 'interaccount') {
      const interAccountRules: Omit<IgnoredTransferRule, 'id'>[] = entries.map((entry) =>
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
      this.interAccountSubmitted.emit({ rules: interAccountRules, processedTxIds });
    } else {
      const clearManualOverrideIds = this.clearManualOverridesOnSave
        ? this.sourceTransactions()
            .filter((tx) => Boolean(tx.manualOverride))
            .map((tx) => tx.id)
        : undefined;
      this.categorizeSubmitted.emit({ entries, clearManualOverrideIds, processedTxIds });
    }
  }

  private buildEntries(): BatchRuleEntry[] | null {
    if (this.ruleBuilderMode() === 'single_keyword') {
      const pattern = this.singleKwPattern.trim();
      if (this.singleKwIsRegex && !isValidRegex(pattern)) {
        this.toast.error('Regex invalide', 'Veuillez vérifier votre expression régulière.');
        return null;
      }
      return [
        {
          ruleType: 'keyword',
          pattern,
          isRegex: this.singleKwIsRegex,
          merchant: this.singleKwMerchant.trim() || pattern,
          categoryId: this.modalCategoryId,
        },
      ];
    }

    const entries: BatchRuleEntry[] = [];
    for (const draft of this.ruleDrafts()) {
      const pattern = draft.pattern.trim();
      if (!draft.enabled || !pattern) continue;
      if (draft.ruleType === 'keyword' && draft.isRegex && !isValidRegex(pattern)) {
        this.toast.error(
          'Regex invalide',
          `Le motif « ${pattern} » n’est pas une expression régulière valide.`,
        );
        return null;
      }
      entries.push({
        ruleType: draft.ruleType,
        pattern,
        isRegex: draft.ruleType === 'keyword' ? draft.isRegex : false,
        merchant: draft.merchant.trim() || pattern,
        categoryId: this.modalCategoryId,
      });
    }
    return entries;
  }
}
