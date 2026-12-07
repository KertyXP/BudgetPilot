import { ChangeDetectionStrategy, Component, ElementRef, input, viewChild } from '@angular/core';
import type { ChartConfiguration, ChartDataset } from 'chart.js';
import { BaseChartCardComponent } from '../base-chart-card.directive';

@Component({
  selector: 'app-dashboard-monthly-chart-card',
  templateUrl: './dashboard-monthly-chart-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardMonthlyChartCardComponent extends BaseChartCardComponent<'bar' | 'line'> {
  readonly labels = input.required<string[]>();
  readonly datasets = input.required<ChartDataset<'bar' | 'line', number[]>[]>();
  readonly stacked = input<boolean>(true);

  readonly monthlyCanvas = viewChild<ElementRef<HTMLCanvasElement>>('monthlyCanvas');

  protected override getCanvasElement(): HTMLCanvasElement | undefined {
    return this.monthlyCanvas()?.nativeElement;
  }

  protected override buildChartConfig(dark: boolean): ChartConfiguration<'bar' | 'line'> | null {
    const labels = this.labels();
    if (labels.length === 0) return null;

    const datasets = this.datasets();
    const stacked = this.stacked();
    const { textColor, gridColor } = this.getThemeTokens(dark);

    return {
      type: 'bar',
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: {
          mode: 'index',
          intersect: false,
        },
        scales: {
          x: {
            stacked,
            ticks: { color: textColor },
            grid: { display: false },
          },
          y: {
            stacked,
            ticks: {
              color: textColor,
              callback: (val: string | number) => `€${val}`,
            },
            grid: { color: gridColor },
          },
        },
        plugins: {
          legend: {
            position: 'bottom',
            labels: {
              color: textColor,
              boxWidth: 10,
              usePointStyle: true,
              font: { size: 11 },
            },
          },
          tooltip: {
            callbacks: {
              label: (ctx) => ` ${ctx.dataset.label}: €${Number(ctx.raw ?? 0).toFixed(2)}`,
            },
          },
        },
      },
    };
  }
}
