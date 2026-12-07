import { ChangeDetectionStrategy, Component, input, model } from '@angular/core';
import { CATEGORY_COLOR_PALETTE } from '../../../models';

@Component({
  selector: 'app-color-palette-picker',
  templateUrl: './color-palette-picker.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class ColorPalettePickerComponent {
  readonly color = model<string>('#3b82f6');
  readonly palette = input<string[]>(CATEGORY_COLOR_PALETTE);
  readonly swatchSize = input<'sm' | 'md'>('md');
}
