import { Pipe, PipeTransform } from '@angular/core';
import { formatIsoDateFr } from '../../models';

@Pipe({ name: 'isoDateFr' })
export class IsoDateFrPipe implements PipeTransform {
  transform(isoDate: string | undefined | null): string {
    return isoDate ? formatIsoDateFr(isoDate) : '';
  }
}
