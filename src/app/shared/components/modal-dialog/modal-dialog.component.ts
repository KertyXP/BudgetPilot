import { ChangeDetectionStrategy, Component, computed, input, output } from '@angular/core';

export type ModalMaxWidth = 'md' | 'lg' | '2xl' | '3xl' | '5xl';

let nextModalUid = 0;

@Component({
  selector: 'app-modal-dialog',
  templateUrl: './modal-dialog.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {
    '(document:keydown.escape)': 'onEscape()',
  },
})
export class ModalDialogComponent {
  readonly title = input<string>('');
  readonly subtitle = input<string>('');
  readonly maxWidth = input<ModalMaxWidth>('lg');
  readonly compact = input<boolean>(false);
  readonly closeOnEscape = input<boolean>(true);
  readonly showFooter = input<boolean>(true);
  readonly customHeader = input<boolean>(false);

  readonly closed = output<void>();

  readonly titleId = `modal-title-${++nextModalUid}`;

  readonly containerClass = computed<string>(() => {
    const height = this.compact() ? 'max-h-[88vh]' : 'max-h-[90vh]';
    switch (this.maxWidth()) {
      case 'md':
        return `${height} max-w-md`;
      case '2xl':
        return `${height} max-w-2xl`;
      case '3xl':
        return `${height} max-w-3xl`;
      case '5xl':
        return `${height} max-w-5xl`;
      case 'lg':
      default:
        return `${height} max-w-lg`;
    }
  });

  onEscape(): void {
    if (this.closeOnEscape()) {
      this.closed.emit();
    }
  }
}
