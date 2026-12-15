export type RejectionReason =
  | 'NoValidCodes'
  | 'MissingContext'
  | 'RepeatedCodeWithinRow'
  | 'CodeQuantityMismatch'
  | 'InvalidQuantity'
  | 'ConflictingNamesForCode';

export type RejectionReasonFilter = 'all' | RejectionReason;

export interface RejectionIssueDto {
  id: string;
  reason: RejectionReason;
  code: string | null;
  relatedRowNumbers: number[];
}

export interface RejectedRowDto {
  id: string;
  rowNumber: number;
  rawText: string;
  quantity: number | null;
  unit: string | null;
  mvo: string | null;
  subaccount: string | null;
  parsedName: string | null;
  parsedCodeCount: number;
  issues: RejectionIssueDto[];
}

export interface RejectedRowListResponse {
  items: RejectedRowDto[];
  page: number;
  pageSize: number;
  totalCount: number;
  totalRejectedCount: number;
  totalReasonCounts: Record<string, number>;
}

export const REJECTION_REASON_LABELS: Record<RejectionReason, string> = {
  NoValidCodes: 'Немає кодів',
  MissingContext: 'Відсутній контекст',
  RepeatedCodeWithinRow: 'Повтор коду в рядку',
  CodeQuantityMismatch: 'Невідповідність кількості',
  InvalidQuantity: 'Некоректна кількість',
  ConflictingNamesForCode: 'Конфлікт назв коду',
};

export const REJECTION_REASON_ORDER: readonly RejectionReason[] = [
  'NoValidCodes',
  'MissingContext',
  'RepeatedCodeWithinRow',
  'CodeQuantityMismatch',
  'InvalidQuantity',
  'ConflictingNamesForCode',
];
