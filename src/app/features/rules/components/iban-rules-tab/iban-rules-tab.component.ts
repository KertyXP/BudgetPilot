import { ChangeDetectionStrategy, Component, computed, inject, signal } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { BudgetStateService } from '../../../../core/services/budget-state.service';
import { RulesConfig, normalizeIban } from '../../../../models';
import { INTERACCOUNT_RULE_TARGET } from '../../rules.models';

@Component({
  selector: 'app-iban-rules-tab',
  imports: [FormsModule],
  templateUrl: './iban-rules-tab.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class IbanRulesTabComponent {
  readonly state = inject(BudgetStateService);
  readonly INTERACCOUNT_RULE_TARGET = INTERACCOUNT_RULE_TARGET;

  readonly ibanInput = signal('');
  readonly ibanMerchant = signal('');
  readonly ibanCategoryId = signal('');

  readonly ibanEntries = computed(() =>
    Object.entries(this.state.rules().ibanRules)
      .map(([iban, target]) => ({
        iban,
        merchant: target.merchant,
        categoryId: target.categoryId,
        categoryColor: this.state.getCategoryColor(target.categoryId),
        categoryLabel: this.state.getCategoryFullLabel(target.categoryId, 'Deleted category'),
      }))
      .sort((a, b) => a.merchant.localeCompare(b.merchant)),
  );

  editIbanRule(iban: string, merchant: string, categoryId: string): void {
    this.ibanInput.set(iban);
    this.ibanMerchant.set(merchant);
    this.ibanCategoryId.set(categoryId);
  }

  async saveIbanRule(): Promise<void> {
    const iban = normalizeIban(this.ibanInput());
    const categoryId = this.ibanCategoryId();
    if (!iban || !categoryId) return;

    const merchant = this.ibanMerchant().trim() || iban;

    if (categoryId === INTERACCOUNT_RULE_TARGET) {
      const ok = await this.state.addInterAccountRule({
        label: merchant,
        destination: iban,
        bidirectional: true,
        enabled: true,
      });
      if (ok) this.resetForm();
      return;
    }

    const current = this.state.rules();
    const updated: RulesConfig = {
      ...current,
      ibanRules: {
        ...current.ibanRules,
        [iban]: { merchant, categoryId },
      },
    };

    const ok = await this.state.updateRulesAndRecategorize(updated, `IBAN rule "${iban}" saved.`);
    if (ok) this.resetForm();
  }

  async deleteIbanRule(iban: string): Promise<void> {
    const current = this.state.rules();
    const updatedIban = { ...current.ibanRules };
    delete updatedIban[iban];
    await this.state.updateRulesAndRecategorize(
      { ...current, ibanRules: updatedIban },
      `IBAN rule "${iban}" deleted.`,
    );
  }

  private resetForm(): void {
    this.ibanInput.set('');
    this.ibanMerchant.set('');
    this.ibanCategoryId.set('');
  }
}
