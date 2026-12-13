import { Component } from '@angular/core';

@Component({
  selector: 'app-inventory-scan-page',
  host: {
    class: 'flex-1 flex flex-col min-h-0 overflow-auto p-6',
  },
  template: `
    <div class="max-w-3xl">
      <h1 class="text-lg font-semibold text-zinc-900">Сесія інвентаризації</h1>
      <p class="mt-1 text-sm text-zinc-500">
        Живий режим сканування QR-кодів перебуває в розробці.
      </p>
    </div>
  `,
})
export class InventoryScanPage {}
