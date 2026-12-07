import { ChangeDetectionStrategy, Component, inject } from '@angular/core';
import { ToastService, ToastType } from '../../core/services/toast.service';

const TOAST_BORDER_CLASSES: Record<ToastType, string> = {
  success: 'border-emerald-200 bg-white/95 dark:border-emerald-800/70 dark:bg-slate-900/95',
  error: 'border-rose-200 bg-white/95 dark:border-rose-800/70 dark:bg-slate-900/95',
  warning: 'border-amber-200 bg-white/95 dark:border-amber-800/70 dark:bg-slate-900/95',
  info: 'border-slate-200 bg-white/95 dark:border-slate-700 dark:bg-slate-900/95',
};

@Component({
  selector: 'app-toast-container',
  templateUrl: './toast-container.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ToastContainerComponent {
  readonly toastService = inject(ToastService);

  toastClasses(type: ToastType): string {
    return TOAST_BORDER_CLASSES[type];
  }
}
