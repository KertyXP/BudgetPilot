import { IbanGroup } from '../../models';

export type RulesTab = 'iban' | 'keywords' | 'groups' | 'transfers';

export const INTERACCOUNT_RULE_TARGET = '__interaccount__';

export interface IbanGroupStatRow {
  group: IbanGroup;
  txCount: number;
  totalSigned: number;
}
