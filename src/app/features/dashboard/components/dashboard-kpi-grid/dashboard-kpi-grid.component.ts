import { ChangeDetectionStrategy, Component, computed, input } from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { DashboardKpiCard } from '../../dashboard.models';

@Component({
  selector: 'app-dashboard-kpi-grid',
  imports: [CurrencyPipe, DecimalPipe, RouterLink],
  templateUrl: './dashboard-kpi-grid.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardKpiGridComponent {
  readonly cards = input.required<DashboardKpiCard[]>();

  readonly gridColsClass = computed(() =>
    this.cards().length >= 5 ? 'xl:grid-cols-5' : 'xl:grid-cols-4',
  );
}
