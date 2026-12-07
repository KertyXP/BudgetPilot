import { ChangeDetectionStrategy, Component, input, output } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { PeriodMode } from '../../dashboard.models';

@Component({
  selector: 'app-dashboard-period-bar',
  imports: [FormsModule],
  templateUrl: './dashboard-period-bar.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardPeriodBarComponent {
  readonly periodMode = input.required<PeriodMode>();
  readonly canNavigate = input.required<boolean>();
  readonly selectedMonthShortLabel = input.required<string>();
  readonly selectedQuarter = input.required<number>();
  readonly selectedYear = input.required<number>();
  readonly rollingWindowShortLabel = input.required<string>();
  readonly customFrom = input.required<string>();
  readonly customTo = input.required<string>();

  readonly periodModeChange = output<PeriodMode>();
  readonly navigatePeriod = output<-1 | 1>();
  readonly customFromChange = output<string>();
  readonly customToChange = output<string>();
}
