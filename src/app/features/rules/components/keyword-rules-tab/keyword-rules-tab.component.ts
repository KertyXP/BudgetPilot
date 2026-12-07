import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../../../core/services/budget-state.service';
import { CategorizationEngineService } from '../../../../core/services/categorization-engine.service';
import { ToastService } from '../../../../core/services/toast.service';
import { KeywordRule, isValidRegex } from '../../../../models';
import { INTERACCOUNT_RULE_TARGET } from '../../rules.models';

interface KeywordRuleRow {
  rule: KeywordRule;
  categoryValid: boolean;
  categoryColor: string;
  categoryLabel: string;
  matchCount: number;
}

@Component({
  selector: 'app-keyword-rules-tab',
  imports: [FormsModule],
  templateUrl: './keyword-rules-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class KeywordRulesTabComponent {
  readonly state = inject(BudgetStateService);
  private readonly engine = inject(CategorizationEngineService);
  private readonly toast = inject(ToastService);

  readonly INTERACCOUNT_RULE_TARGET = INTERACCOUNT_RULE_TARGET;

  readonly editingKeywordId = signal<string | null>(null);
  readonly kwPattern = signal('');
  readonly kwIsRegex = signal(false);
  readonly kwMerchant = signal('');
  readonly kwCategoryId = signal('');

  /** Precomputed rows including match counts so regexes aren't re-run on every CD cycle */
  readonly keywordRows = computed<KeywordRuleRow[]>(() => {
    const activeTxs = this.state.activeTransactions();
    const catMap = this.state.categoryMap();
    return this.state.rules().keywordRules.map((rule) => ({
      rule,
      categoryValid: catMap.has(rule.categoryId),
      categoryColor: this.state.getCategoryColor(rule.categoryId),
      categoryLabel: this.state.getCategoryFullLabel(rule.categoryId, 'Deleted category'),
      matchCount: activeTxs.filter((tx) => this.engine.matchesKeywordRule(tx, rule)).length,
    }));
  });

  startEditKeyword(rule: KeywordRule): void {
    this.editingKeywordId.set(rule.id);
    this.kwPattern.set(rule.pattern);
    this.kwIsRegex.set(rule.isRegex);
    this.kwMerchant.set(rule.merchant);
    this.kwCategoryId.set(rule.categoryId);
  }

  cancelEditKeyword(): void {
    this.editingKeywordId.set(null);
    this.kwPattern.set('');
    this.kwIsRegex.set(false);
    this.kwMerchant.set('');
    this.kwCategoryId.set('');
  }

  async saveKeywordRule(): Promise<void> {
    const pattern = this.kwPattern().trim();
    const categoryId = this.kwCategoryId();
    if (!pattern || !categoryId) return;

    const isRegex = this.kwIsRegex();
    if (isRegex && !isValidRegex(pattern)) {
      this.toast.error('Invalid Regex', 'Please check the syntax of your regular expression.');
      return;
    }

    const current = this.state.rules();
    const editId = this.editingKeywordId();
    const merchant = this.kwMerchant().trim() || pattern;

    if (categoryId === INTERACCOUNT_RULE_TARGET) {
      const nextInterAccount = [
        {
          id: this.state.generateId('ign'),
          label: merchant,
          keyword: pattern,
          isRegex,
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
        `Inter-account rule "${merchant}" added.`,
      );
      if (ok) this.cancelEditKeyword();
      return;
    }

    const updatedKeywords: KeywordRule[] = editId
      ? current.keywordRules.map((r) =>
          r.id === editId ? { ...r, pattern, isRegex, merchant, categoryId } : r,
        )
      : [
          {
            id: this.state.generateId('kw'),
            pattern,
            isRegex,
            merchant,
            categoryId,
          },
          ...current.keywordRules,
        ];

    const ok = await this.state.updateRulesAndRecategorize(
      { ...current, keywordRules: updatedKeywords },
      editId ? 'Keyword rule updated.' : 'Keyword rule added.',
    );
    if (ok) this.cancelEditKeyword();
  }

  async deleteKeywordRule(id: string): Promise<void> {
    const current = this.state.rules();
    const updatedKeywords = current.keywordRules.filter((r) => r.id !== id);
    await this.state.updateRulesAndRecategorize(
      { ...current, keywordRules: updatedKeywords },
      'Keyword rule deleted.',
    );
    if (this.editingKeywordId() === id) {
      this.cancelEditKeyword();
    }
  }
}
