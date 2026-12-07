import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';
import { DashboardAccent } from '../../dashboard.models';

@Component({
  selector: 'app-dashboard-filter-banner',
  templateUrl: './dashboard-filter-banner.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardFilterBannerComponent {
  readonly prefixLabel = input<string>('Active category filter:');
  readonly label = input.required<string>();
  readonly dotColor = input.required<string>();
  readonly accent = input<DashboardAccent>('indigo');
  readonly parentLabel = input<string | null>(null);
  readonly showViewTransactions = input<boolean>(false);

  readonly selectParentRequested = output<void>();
  readonly viewTransactionsRequested = output<void>();
  readonly clearRequested = output<void>();

  readonly bannerClass = computed(() => {
    switch (this.accent()) {
      case 'emerald':
        return 'border-emerald-200 bg-emerald-50/80 dark:border-emerald-900/70 dark:bg-emerald-950/50';
      case 'sky':
        return 'border-sky-200 bg-sky-50/80 dark:border-sky-900/70 dark:bg-sky-950/50';
      case 'indigo':
      default:
        return 'border-indigo-200 bg-indigo-50/80 dark:border-indigo-900/70 dark:bg-indigo-950/50';
    }
  });

  readonly textClass = computed(() => {
    switch (this.accent()) {
      case 'emerald':
        return 'text-emerald-900 dark:text-emerald-200';
      case 'sky':
        return 'text-sky-900 dark:text-sky-200';
      case 'indigo':
      default:
        return 'text-indigo-900 dark:text-indigo-200';
    }
  });

  readonly primaryBtnClass = computed(() => {
    switch (this.accent()) {
      case 'emerald':
        return 'bg-emerald-600 hover:bg-emerald-500';
      case 'sky':
        return 'bg-sky-600 hover:bg-sky-500';
      case 'indigo':
      default:
        return 'bg-indigo-600 hover:bg-indigo-500';
    }
  });

  readonly secondaryBtnClass = computed(() => {
    switch (this.accent()) {
      case 'emerald':
        return 'border-emerald-300 text-emerald-800 hover:bg-emerald-50 dark:border-emerald-800 dark:text-emerald-200';
      case 'sky':
        return 'border-sky-300 text-sky-800 hover:bg-sky-50 dark:border-sky-800 dark:text-sky-200';
      case 'indigo':
      default:
        return 'border-indigo-300 text-indigo-800 hover:bg-indigo-50 dark:border-indigo-800 dark:text-indigo-200';
    }
  });
}
