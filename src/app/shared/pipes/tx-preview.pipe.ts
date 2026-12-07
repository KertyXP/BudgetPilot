import { Pipe, PipeTransform } from '@angular/core';
import { Transaction, TransactionPreviewInfo, parseTransactionPreview } from '../../models';

@Pipe({ name: 'txPreview' })
export class TxPreviewPipe implements PipeTransform {
  transform(tx: Transaction, redundantLabel?: string): TransactionPreviewInfo {
    return parseTransactionPreview(tx, redundantLabel);
  }
}
