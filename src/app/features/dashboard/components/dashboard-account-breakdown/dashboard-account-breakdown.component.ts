import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { AccountFlowSummary } from '../../dashboard.models';

@Component({
  selector: 'app-dashboard-account-breakdown',
  imports: [CurrencyPipe],
  templateUrl: './dashboard-account-breakdown.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardAccountBreakdownComponent {
  readonly accounts = input.required<AccountFlowSummary[]>();
  readonly showOutflows = input<boolean>(false);
}
