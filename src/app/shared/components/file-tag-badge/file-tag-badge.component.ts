import { ChangeDetectionStrategy, Component, input } from '@angular/core';
import { FileTag } from '../../../models';

@Component({
  selector: 'app-file-tag-badge',
  templateUrl: './file-tag-badge.component.html',
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class FileTagBadgeComponent {
  readonly tag = input.required<FileTag>();
  readonly semibold = input<boolean>(true);
}
