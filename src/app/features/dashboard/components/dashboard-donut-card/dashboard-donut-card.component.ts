import {
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  computed,
  input,
  output,
  viewChild,
} from '@angular/core';
import { CurrencyPipe, DecimalPipe } from '@angular/common';
import type { ChartConfiguration } from 'chart.js';
import { DashboardAccent, DonutSliceItem } from '../../dashboard.models';
import { BaseChartCardComponent } from '../base-chart-card.directive';

@Component({
  selector: 'app-dashboard-donut-card',
  imports: [CurrencyPipe, DecimalPipe],
  templateUrl: './dashboard-donut-card.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class DashboardDonutCardComponent extends BaseChartCardComponent<'doughnut'> {
  readonly slices = input.required<DonutSliceItem[]>();
  readonly selectedId = input<string | null>(null);
  readonly highlightedParentId = input<string | null>(null);
  readonly accent = input<DashboardAccent>('indigo');
  readonly amountPrefix = input<string>('');
  readonly isMonthlyAverageMode = input<boolean>(false);
  readonly showLevelToggle = input<boolean>(false);
  readonly chartLevel = input<1 | 2>(1);
  readonly subcategories = input<DonutSliceItem[]>([]);
  readonly subcategoryParentLabel = input<string | null>(null);

  readonly sliceSelected = output<string>();
  readonly chartLevelChange = output<1 | 2>();

  readonly donutCanvas = viewChild<ElementRef<HTMLCanvasElement>>('donutCanvas');

  readonly activeLevelBtnClass = computed(() =>
    this.accent() === 'emerald'
      ? 'bg-white text-emerald-600 shadow-xs dark:bg-slate-900 dark:text-emerald-400'
      : 'bg-white text-indigo-600 shadow-xs dark:bg-slate-900 dark:text-indigo-400',
  );

  readonly activeSliceClass = computed(() => {
    switch (this.accent()) {
      case 'emerald':
        return 'bg-emerald-50 ring-1 ring-emerald-300 dark:bg-emerald-950/70 dark:ring-emerald-700';
      case 'sky':
        return 'bg-sky-50 ring-1 ring-sky-300 dark:bg-sky-950/70 dark:ring-sky-700';
      case 'indigo':
      default:
        return 'bg-indigo-50 ring-1 ring-indigo-300 dark:bg-indigo-950/70 dark:ring-indigo-700';
    }
  });

  readonly amountTextClass = computed(() =>
    this.accent() === 'emerald'
      ? 'text-emerald-700 dark:text-emerald-400'
      : 'text-slate-900 dark:text-white',
  );

  readonly subAmountTextClass = computed(() =>
    this.accent() === 'emerald'
      ? 'text-emerald-700 dark:text-emerald-400'
      : 'text-slate-800 dark:text-slate-100',
  );

  isSliceHighlighted(sliceId: string): boolean {
    const active = this.selectedId();
    if (!active) return false;
    if (active === sliceId) return true;
    return this.chartLevel() === 1 && this.highlightedParentId() === sliceId;
  }

  protected override getCanvasElement(): HTMLCanvasElement | undefined {
    return this.donutCanvas()?.nativeElement;
  }

  protected override buildChartConfig(dark: boolean): ChartConfiguration<'doughnut'> | null {
    const slices = this.slices();
    if (slices.length === 0) return null;

    const selected = this.selectedId();
    const parentHighlight = this.highlightedParentId();
    const level = this.chartLevel();
    const isAvg = this.isMonthlyAverageMode();
    const tokens = this.getThemeTokens(dark);

    return {
      type: 'doughnut',
      data: {
        labels: slices.map((s) => s.name),
        datasets: [
          {
            data: slices.map((s) => s.value),
            backgroundColor: slices.map((s) => {
              if (!selected) return s.color;
              const matches = s.id === selected || (level === 1 && s.id === parentHighlight);
              return matches ? s.color : `${s.color}44`;
            }),
            borderColor: tokens.surfaceBorderColor,
            borderWidth: 2,
            hoverOffset: 8,
          },
        ],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        cutout: '64%',
        onClick: (_event, elements) => {
          if (elements.length > 0) {
            const clicked = slices[elements[0].index];
            if (clicked) {
              this.sliceSelected.emit(clicked.id);
            }
          }
        },
        plugins: {
          legend: { display: false },
          tooltip: {
            callbacks: {
              label: (ctx) => {
                const val = Number(ctx.raw ?? 0);
                const pct = slices[ctx.dataIndex]?.sharePct ?? 0;
                const unit = isAvg ? '/mo' : '';
                return ` ${ctx.label}: €${val.toFixed(2)}${unit} (${pct.toFixed(1)}%)`;
              },
            },
          },
        },
      },
    };
  }
}
