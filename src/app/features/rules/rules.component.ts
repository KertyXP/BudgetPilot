import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { BaseTabbedPageComponent } from '../../shared/base/base-tabbed-page.directive';
import { RulesBackupActionsComponent } from '../../shared/components/rules-backup-actions/rules-backup-actions.component';
import { IbanGroupsTabComponent } from './components/iban-groups-tab/iban-groups-tab.component';
import { IbanRulesTabComponent } from './components/iban-rules-tab/iban-rules-tab.component';
import { KeywordRulesTabComponent } from './components/keyword-rules-tab/keyword-rules-tab.component';
import { TransfersRulesTabComponent } from './components/transfers-rules-tab/transfers-rules-tab.component';
import { RulesTab } from './rules.models';

@Component({
  selector: 'app-rules',
  imports: [
    RulesBackupActionsComponent,
    IbanRulesTabComponent,
    KeywordRulesTabComponent,
    IbanGroupsTabComponent,
    TransfersRulesTabComponent,
  ],
  templateUrl: './rules.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class RulesComponent extends BaseTabbedPageComponent<RulesTab> {
  readonly state = inject(BudgetStateService);

  readonly ibanRuleCount = computed(() => Object.keys(this.state.rules().ibanRules).length);
  readonly interAccountRulesCount = computed(
    () => (this.state.rules().ignoredTransferRules ?? []).length,
  );

  protected override getDefaultTab(): RulesTab {
    return 'iban';
  }

  protected override resolveTabFromQuery(param: string | null): RulesTab | null {
    if (param === 'iban' || param === 'keywords' || param === 'groups' || param === 'transfers') {
      return param;
    }
    return null;
  }
}
