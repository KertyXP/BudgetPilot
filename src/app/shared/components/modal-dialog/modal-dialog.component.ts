import { Component, input, output } from '@angular/core';

export type ModalMaxWidth = 'md' | 'lg' | '2xl' | '3xl';

@Component({
  selector: 'app-modal-dialog',
  standalone: true,
  templateUrl: './modal-dialog.component.html',
})
export class ModalDialogComponent {
  readonly title = input.required<string>();
  readonly subtitle = input<string>('');
  readonly maxWidth = input<ModalMaxWidth>('lg');
  readonly compact = input<boolean>(false);

  readonly closed = output<void>();

  containerClass(): string {
    const height = this.compact() ? 'max-h-[88vh]' : 'max-h-[90vh]';
    switch (this.maxWidth()) {
      case 'md':
        return `${height} max-w-md`;
      case '2xl':
        return `${height} max-w-2xl`;
      case '3xl':
        return `${height} max-w-3xl`;
      case 'lg':
      default:
        return `${height} max-w-lg`;
    }
  }
}
