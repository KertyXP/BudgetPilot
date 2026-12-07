import { ChangeDetectionStrategy, Component, computed, inject } from '@angular/core';
import { RouterLink } from '@angular/router';
import { BudgetStateService } from '../../core/services/budget-state.service';
import { BaseTabbedPageComponent } from '../../shared/base/base-tabbed-page.directive';
import { RulesBackupActionsComponent } from '../../shared/components/rules-backup-actions/rules-backup-actions.component';
import { CategoriesSettingsTabComponent } from './components/categories-settings-tab/categories-settings-tab.component';
import { TransfersSettingsTabComponent } from './components/transfers-settings-tab/transfers-settings-tab.component';

export type SettingsTab = 'categories' | 'transfers';

@Component({
  selector: 'app-settings',
  imports: [
    RouterLink,
    RulesBackupActionsComponent,
    CategoriesSettingsTabComponent,
    TransfersSettingsTabComponent,
  ],
  templateUrl: './settings.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class SettingsComponent extends BaseTabbedPageComponent<SettingsTab> {
  readonly state = inject(BudgetStateService);

  readonly interAccountRulesCount = computed(
    () => (this.state.rules().ignoredTransferRules ?? []).length,
  );

  protected override getDefaultTab(): SettingsTab {
    return 'categories';
  }

  protected override resolveTabFromQuery(param: string | null): SettingsTab | null {
    if (param === 'transfers' || param === 'interaccount') return 'transfers';
    if (param === 'categories') return 'categories';
    return null;
  }
}
