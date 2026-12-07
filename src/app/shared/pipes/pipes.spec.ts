import { Transaction } from '../../models';
import { IbanFormatPipe, IsoDateFrPipe, TxPreviewPipe } from './index';

describe('Shared Pipes', () => {
  it('IbanFormatPipe formats normalized and spaced IBANs', () => {
    const pipe = new IbanFormatPipe();
    expect(pipe.transform('be68539007547034')).toBe('BE68 5390 0754 7034');
    expect(pipe.transform(null)).toBe('');
  });

  it('IsoDateFrPipe converts ISO dates to DD/MM/YYYY', () => {
    const pipe = new IsoDateFrPipe();
    expect(pipe.transform('2026-11-25')).toBe('25/11/2026');
    expect(pipe.transform(undefined)).toBe('');
  });

  it('TxPreviewPipe extracts channel and communication cleanly', () => {
    const pipe = new TxPreviewPipe();
    const tx: Transaction = {
      id: 'tx1',
      date: '2026-05-01',
      amount: -25,
      currency: 'EUR',
      counterpartyName: 'DELHAIZE',
      details: 'PAIEMENT AVEC LA CARTE DE DEBIT BANCONTACT DELHAIZE 01/05/2026 09:45',
    };
    const preview = pipe.transform(tx);
    expect(preview.channel).toContain('Bancontact');
    expect(preview.extra).toContain('09:45');
  });
});
