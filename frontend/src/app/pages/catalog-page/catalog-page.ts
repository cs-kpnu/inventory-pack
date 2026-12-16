import { Component, DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute } from '@angular/router';
import { LedgerEntryService } from '../../services/ledger-entry.service';
import { LedgerToolbar } from '../../components/ledger-toolbar/ledger-toolbar';
import { LedgerTable } from '../../components/ledger-table/ledger-table';
import { LedgerPagination } from '../../components/ledger-pagination/ledger-pagination';
import { DesktopOnlyGate } from '../../components/desktop-only-gate/desktop-only-gate';

@Component({
  selector: 'app-catalog-page',
  imports: [DesktopOnlyGate, LedgerToolbar, LedgerTable, LedgerPagination],
  templateUrl: './catalog-page.html',
  host: {
    class: 'flex-1 flex flex-col min-h-0',
  },
})
export class CatalogPage {
  readonly ledgerService = inject(LedgerEntryService);
  private readonly route = inject(ActivatedRoute);
  private readonly destroyRef = inject(DestroyRef);

  constructor() {
    this.route.queryParams.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.ledgerService.syncQueryParams(params);
    });
  }
}
