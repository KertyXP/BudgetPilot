import { Component, input } from '@angular/core';
import { FileTag } from '../../../models';

@Component({
  selector: 'app-file-tag-badge',
  standalone: true,
  templateUrl: './file-tag-badge.component.html',
})
export class FileTagBadgeComponent {
  readonly tag = input.required<FileTag>();
  readonly semibold = input<boolean>(true);
}
