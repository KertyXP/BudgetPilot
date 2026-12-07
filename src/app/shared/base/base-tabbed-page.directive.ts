import { Directive, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';

/**
 * Abstract Angular base class for tabbed feature pages synchronized with a `?tab=...` query parameter.
 */
@Directive()
export abstract class BaseTabbedPageComponent<TTab extends string> {
  protected readonly route = inject(ActivatedRoute);
  readonly activeTab = signal<TTab>(this.getDefaultTab());

  constructor() {
    this.route.queryParamMap.pipe(takeUntilDestroyed()).subscribe((params) => {
      const resolved = this.resolveTabFromQuery(params.get('tab'));
      if (resolved) {
        this.activeTab.set(resolved);
      }
    });
  }

  protected abstract getDefaultTab(): TTab;

  protected abstract resolveTabFromQuery(param: string | null): TTab | null;

  selectTab(tab: TTab): void {
    this.activeTab.set(tab);
  }
}
