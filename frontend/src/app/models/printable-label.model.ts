export interface PrintableLabelItem {
  assetId: string;
  payload: string;
  name: string;
  code: string;
  mvo: string | null;
  registeredForMvo: string | null;
  allocatedAt: string;
  printConfirmedAt: string | null;
  subaccount: string;
  qrDataUrl?: string;
}
