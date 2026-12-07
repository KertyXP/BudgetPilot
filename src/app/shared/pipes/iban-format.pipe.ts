import { Pipe, PipeTransform } from '@angular/core';
import { formatIban } from '../../models';

@Pipe({ name: 'ibanFormat' })
export class IbanFormatPipe implements PipeTransform {
  transform(iban: string | undefined | null): string {
    return formatIban(iban);
  }
}
