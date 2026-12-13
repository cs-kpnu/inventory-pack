import { Component } from '@angular/core';

@Component({
  selector: 'app-login-page',
  host: {
    class: 'flex-1 flex flex-col items-center justify-center p-6',
  },
  template: `
    <div class="w-full max-w-sm rounded-lg border border-zinc-200 bg-white p-6 text-center shadow-xs">
      <h1 class="text-base font-semibold text-zinc-900">Вхід у UniAccounting</h1>
      <p class="mt-1 text-xs text-zinc-500">
        Авторизація через Google буде підключена на наступному етапі.
      </p>
    </div>
  `,
})
export class LoginPage {}
