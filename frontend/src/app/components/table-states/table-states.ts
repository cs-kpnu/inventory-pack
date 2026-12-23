import { Component, input, output } from '@angular/core';
import { LucideRotateCw, LucideWifiOff } from '@lucide/angular';

@Component({
  selector: 'app-table-skeleton',
  host: {
    class: 'flex flex-col flex-1 min-h-0',
  },
  styles: [
    `
      @keyframes table-shimmer {
        0% {
          background-position: -400px 0;
        }
        100% {
          background-position: 400px 0;
        }
      }

      .table-skel {
        background: linear-gradient(90deg, #efefef 25%, #f8f8f8 50%, #efefef 75%);
        background-size: 800px 100%;
        animation: table-shimmer 1.4s ease-in-out infinite;
      }

      @media (prefers-reduced-motion: reduce) {
        .table-skel {
          animation: none;
        }
      }
    `,
  ],
  template: `
    <div aria-busy="true" aria-label="Завантаження даних" class="flex-1 flex flex-col min-h-0" role="status">
      <!-- Mobile skeleton cards (< 768px) -->
      <div class="md:hidden p-3 space-y-2.5 flex-1 bg-[#F5F5F5] overflow-hidden">
        @for (_ of mobileCards; track $index) {
          <div class="rounded-md bg-white border border-[#E5E5E5] p-3.5 space-y-2.5">
            <div class="h-4 w-4/5 rounded table-skel"></div>
            <div class="h-3.5 w-3/5 rounded table-skel"></div>
            <div class="h-4 w-28 rounded table-skel"></div>
          </div>
        }
      </div>

      <!-- Desktop skeleton rows (>= 768px) -->
      <div class="hidden md:block flex-1 bg-white p-5 space-y-3 overflow-hidden">
        @for (widthClass of rowWidths; track $index) {
          <div class="flex items-center gap-4 py-2 border-b border-[#F0F0F0]">
            <div class="h-3.5 w-12 rounded table-skel shrink-0"></div>
            <div class="h-3.5 w-16 rounded table-skel shrink-0"></div>
            <div [class]="widthClass" class="h-4 rounded table-skel"></div>
            <div class="h-3.5 w-28 rounded table-skel ml-auto shrink-0"></div>
            <div class="h-4 w-24 rounded table-skel shrink-0"></div>
          </div>
        }
      </div>
    </div>
  `,
})
export class TableSkeleton {
  readonly mobileCards = [1, 2, 3, 4];
  readonly rowWidths = ['w-2/5', 'w-1/3', 'w-1/2', 'w-1/4', 'w-3/5', 'w-2/5'];
}

@Component({
  selector: 'app-table-error-state',
  imports: [LucideRotateCw, LucideWifiOff],
  host: {
    class: 'flex flex-col flex-1 min-h-0',
  },
  template: `
    <div class="flex-1 bg-white flex flex-col items-center justify-center p-8 text-center" role="alert">
      <div class="w-full max-w-md rounded-md border border-[#E5E5E5] bg-[#FAFAFA] p-6 space-y-3">
        <div
          class="inline-flex w-11 h-11 rounded-md border border-[#FECACA] bg-[#FEF2F2] text-[#DC2626] items-center justify-center"
        >
          <svg [size]="20" lucideWifiOff></svg>
        </div>
        <div class="text-base font-semibold text-[#171717]">Не вдалося завантажити дані</div>
        <p class="text-sm text-[#525252]">
          {{ message() || 'Сервер не відповідає або зникло підключення до інтернету.' }}
        </p>
        <div class="pt-2">
          <button
            (click)="retry.emit()"
            class="inline-flex items-center gap-2 px-4 py-2 rounded-md bg-[#171717] hover:bg-[#262626] text-white text-sm font-semibold cursor-pointer transition-colors"
            type="button"
          >
            <svg [size]="16" lucideRotateCw></svg>
            <span>Спробувати ще раз</span>
          </button>
        </div>
      </div>
    </div>
  `,
})
export class TableErrorState {
  readonly message = input<string | null>(null);
  readonly retry = output<void>();
}
