import { DestroyRef, Directive, effect, inject, input } from '@angular/core';
import {
  ArcElement,
  BarController,
  BarElement,
  CategoryScale,
  Chart,
  type ChartConfiguration,
  type ChartType,
  DoughnutController,
  Legend,
  LineController,
  LineElement,
  LinearScale,
  PointElement,
  Tooltip,
} from 'chart.js';

Chart.register(
  DoughnutController,
  BarController,
  LineController,
  ArcElement,
  BarElement,
  LineElement,
  PointElement,
  CategoryScale,
  LinearScale,
  Tooltip,
  Legend,
);

export interface ChartThemeTokens {
  textColor: string;
  gridColor: string;
  surfaceBorderColor: string;
}

/**
 * Abstract Angular base class for Chart.js card components.
 * Parameterized by `TType` so subclasses get full Chart.js option type safety.
 * Handles common card inputs, theme color tokens, safe canvas 2D context checking,
 * reactive chart rendering, and automatic cleanup via `DestroyRef`.
 */
@Directive()
export abstract class BaseChartCardComponent<TType extends ChartType = ChartType> {
  readonly title = input.required<string>();
  readonly subtitle = input.required<string>();
  readonly emptyMessage = input<string>('No data in this period.');
  readonly isDark = input<boolean>(false);

  private chart: Chart<TType> | null = null;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.destroyChart());

    effect(() => {
      const canvasEl = this.getCanvasElement();
      const dark = this.isDark();
      const config = this.buildChartConfig(dark);

      if (!canvasEl || !config || !canvasEl.getContext?.('2d')) {
        this.destroyChart();
        return;
      }

      this.destroyChart();
      this.chart = new Chart<TType>(canvasEl, config);
    });
  }

  protected abstract getCanvasElement(): HTMLCanvasElement | undefined;

  protected abstract buildChartConfig(dark: boolean): ChartConfiguration<TType> | null;

  protected getThemeTokens(dark: boolean): ChartThemeTokens {
    return {
      textColor: dark ? '#94a3b8' : '#475569',
      gridColor: dark ? 'rgba(148, 163, 184, 0.12)' : 'rgba(148, 163, 184, 0.22)',
      surfaceBorderColor: dark ? '#0f172a' : '#ffffff',
    };
  }

  protected destroyChart(): void {
    this.chart?.destroy();
    this.chart = null;
  }
}
