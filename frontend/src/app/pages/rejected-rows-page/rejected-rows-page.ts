import { Component } from '@angular/core';

@Component({
  selector: 'app-rejected-rows-page',
  host: {
    class: 'flex-1 flex flex-col min-h-0 overflow-auto p-6',
  },
  template: `
    <div class="max-w-3xl">
      <h1 class="text-lg font-semibold text-zinc-900">Відхилені рядки</h1>
      <p class="mt-1 text-sm text-zinc-500">
        Розділ перегляду відхилених рядків імпорту перебуває в розробці.
      </p>
    </div>
  `,
})
export class RejectedRowsPage {}
