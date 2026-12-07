import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CurrencyPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DashboardAccent, TopMerchant } from '../../dashboard.models';

@Component({
  selector: 'app-dashboard-top-counterparties',
  imports: [CurrencyPipe, RouterLink],
  templateUrl: './dashboard-top-counterparties.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardTopCounterpartiesComponent {
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
  readonly categoryLabel = input<string | null>(null);
  readonly emptyMessage = input<string>('No transactions to rank for this filter.');
  readonly items = input.required<TopMerchant[]>();
  readonly accent = input<DashboardAccent>('indigo');
  readonly barColor = input.required<string>();
  readonly amountPrefix = input<string>('');
  readonly isMonthlyAverageMode = input<boolean>(false);
  readonly linkLabel = input.required<string>();
  readonly linkRouterLink = input<string>('/transactions');
  readonly linkQueryParams = input<Record<string, string>>({ category: 'all' });
  readonly ibanGroupTooltip = input<string>('Combined amounts across multiple grouped IBANs');

  readonly accentTextClass = computed(() =>
    this.accent() === 'emerald'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-indigo-600 dark:text-indigo-400',
  );

  readonly rankBadgeClass = computed(() =>
    this.accent() === 'emerald'
      ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/70 dark:text-emerald-300'
      : 'bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300',
  );

  readonly amountTextClass = computed(() =>
    this.accent() === 'emerald'
      ? 'text-emerald-600 dark:text-emerald-400'
      : 'text-slate-900 dark:text-white',
  );
}
