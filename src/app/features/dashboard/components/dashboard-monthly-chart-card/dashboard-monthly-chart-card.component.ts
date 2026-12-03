import { Component, ElementRef, OnDestroy, effect, input, viewChild } from '@angular/core';
import Chart, { type ChartDataset } from 'chart.js/auto';

@Component({
  selector: 'app-dashboard-monthly-chart-card',
  standalone: true,
  templateUrl: './dashboard-monthly-chart-card.component.html',
})
export class DashboardMonthlyChartCardComponent implements OnDestroy {
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
  readonly emptyMessage = input<string>('Aucune donnée mensuelle sur cette période.');
  readonly labels = input.required<string[]>();
  readonly datasets = input.required<ChartDataset<'bar' | 'line', number[]>[]>();
  readonly stacked = input<boolean>(true);
  readonly isDark = input<boolean>(false);

  readonly monthlyCanvas = viewChild<ElementRef<HTMLCanvasElement>>('monthlyCanvas');
  private chart: Chart | null = null;

  constructor() {
    effect(() => {
      const canvasEl = this.monthlyCanvas()?.nativeElement;
      const labels = this.labels();
      const datasets = this.datasets();
      const stacked = this.stacked();
      const dark = this.isDark();

      if (!canvasEl || labels.length === 0 || !canvasEl.getContext?.('2d')) {
        this.chart?.destroy();
        this.chart = null;
        return;
      }

      const textColor = dark ? '#94a3b8' : '#475569';
      const gridColor = dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)';

      this.chart?.destroy();
      this.chart = new Chart(canvasEl, {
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
                callback: (val: string | number) => `${val} €`,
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
                label: (ctx) => ` ${ctx.dataset.label}: ${Number(ctx.raw ?? 0).toFixed(2)} €`,
              },
            },
          },
        },
      });
    });
  }

  ngOnDestroy(): void {
    this.chart?.destroy();
  }
}
