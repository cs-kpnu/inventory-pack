import { computed, inject, Injectable, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { firstValueFrom } from 'rxjs';
import * as QRCode from 'qrcode';
import { AssetPrintConfirmationDto } from '../models/ledger-entry.model';
import { PrintableLabelItem } from '../models/printable-label.model';
import { LedgerExpansionService } from './ledger-expansion.service';
import { LedgerSelectionService } from './ledger-selection.service';

@Injectable({
  providedIn: 'root',
})
export class AssetPrintService {
  private readonly selection = inject(LedgerSelectionService);
  private readonly expansion = inject(LedgerExpansionService);
  private readonly http = inject(HttpClient);

  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly message = signal<string | null>(null);

  private readonly qrCache = new Map<string, string>();

  /**
   * Computed list of all currently selected assets with their ledger & code metadata.
   */
  readonly selectedLabels = computed<PrintableLabelItem[]>(() => {
    const selectedAssetIds = this.selection.selectedAssetIds();
    if (selectedAssetIds.size === 0) return [];

    const details = this.expansion.detailStates();
    const result: PrintableLabelItem[] = [];
    const seen = new Set<string>();

    for (const [, state] of details) {
      if (!state.entry) continue;
      const entry = state.entry;
      for (const code of entry.codes) {
        for (const asset of code.assets) {
          if (selectedAssetIds.has(asset.id) && !seen.has(asset.id)) {
            seen.add(asset.id);
            result.push({
              assetId: asset.id,
              payload: asset.payload,
              name: entry.name,
              code: code.code,
              mvo: asset.registeredForMvo ?? entry.mvo,
              registeredForMvo: asset.registeredForMvo,
              allocatedAt: asset.allocatedAt,
              subaccount: entry.subaccount,
              qrDataUrl: this.qrCache.get(asset.payload),
            });
          }
        }
      }
    }

    return result;
  });

  readonly selectionReady = computed(() => {
    const states = this.expansion.detailStates();
    return (
      Array.from(this.selection.selectedCodesByEntry().keys()).every(
        (id) => !!states.get(id)?.entry,
      ) && this.selectedLabels().length === this.selection.selectedAssetCount()
    );
  });

  readonly selectionError = computed(() => {
    const states = this.expansion.detailStates();
    return Array.from(this.selection.selectedCodesByEntry().keys()).some(
      (id) => !!states.get(id)?.error,
    );
  });

  async setPrintConfirmation(assetIds: string[], printed: boolean): Promise<boolean> {
    if (this.saving() || assetIds.length === 0) return false;
    if (assetIds.length > 10000) {
      this.error.set(
        'За один раз можна змінити позначки не більше ніж для 10 000 об’єктів. Зменште вибірку.',
      );
      return false;
    }
    this.saving.set(true);
    this.error.set(null);
    this.message.set(null);
    try {
      const updates = await firstValueFrom(
        this.http.patch<AssetPrintConfirmationDto[]>('/api/assets/print-confirmation', {
          assetIds,
          printed,
        }),
      );
      this.expansion.updatePrintConfirmations(updates);
      this.message.set(
        printed
          ? `Друк підтверджено. Об’єктів: ${updates.length}.`
          : `Позначку друку знято. Об’єктів: ${updates.length}.`,
      );
      return true;
    } catch (err: unknown) {
      if (!(err instanceof HttpErrorResponse && err.status === 401)) {
        this.error.set('Не вдалося зберегти позначки. Перевірте з’єднання та повторіть дію.');
      }
      return false;
    } finally {
      this.saving.set(false);
    }
  }

  /**
   * Ensures all selected entries have their detail loaded in expansion service.
   */
  ensureSelectedDetailsLoaded(): void {
    const selectedCodes = this.selection.selectedCodesByEntry();
    for (const entryId of selectedCodes.keys()) {
      if (!this.expansion.detailStates().get(entryId)?.entry) {
        this.expansion.loadDetail(entryId);
      }
    }
  }

  /**
   * Generates or retrieves from cache the QR code data URL for a given payload.
   */
  async generateQr(payload: string): Promise<string> {
    const cached = this.qrCache.get(payload);
    if (cached) return cached;

    const dataUrl = await QRCode.toDataURL(payload, {
      errorCorrectionLevel: 'M',
      margin: 1,
      width: 256,
      color: {
        dark: '#000000',
        light: '#ffffff',
      },
    });

    this.qrCache.set(payload, dataUrl);
    return dataUrl;
  }

  /**
   * Generates QR codes for all given labels concurrently.
   */
  async generateAllQrs(labels: PrintableLabelItem[]): Promise<PrintableLabelItem[]> {
    const updated = await Promise.all(
      labels.map(async (item) => {
        const qrDataUrl = await this.generateQr(item.payload);
        return {
          ...item,
          qrDataUrl,
        };
      }),
    );
    return updated;
  }
}
