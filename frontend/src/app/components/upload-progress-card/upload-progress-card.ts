import { Component, input } from '@angular/core';
import { LucideFile } from '@lucide/angular';
import { ExcelImportProgress } from '../../services/asset-import.service';

@Component({
  selector: 'app-upload-progress-card',
  imports: [LucideFile],
  styles: [
    `
      @keyframes upload-pulse-bar {
        0%,
        100% {
          opacity: 0.45;
        }
        50% {
          opacity: 1;
        }
      }

      .upload-animate-bar {
        animation: upload-pulse-bar 1.1s ease-in-out infinite;
      }

      @media (prefers-reduced-motion: reduce) {
        .upload-animate-bar {
          animation: none;
        }
      }
    `,
  ],
  template: `
    @let p = progress();
    <div class="rounded-md border border-[#E5E5E5] bg-[#FAFAFA] p-4 space-y-2.5 text-left">
      <div class="flex items-center justify-between gap-2 text-sm">
        <span class="font-medium text-[#171717] truncate flex items-center gap-2 min-w-0">
          <svg [size]="16" class="text-[#525252] shrink-0" lucideFile></svg>
          <span class="truncate">{{ p.fileName }}</span>
        </span>
        <span class="font-mono text-[13px] font-semibold text-[#171717] shrink-0">
          @if (p.stage === 'done') {
            100%
          } @else if (p.stage === 'processing') {
            Обробка…
          } @else {
            {{ p.percent }}%
          }
        </span>
      </div>

      <div
        [attr.aria-valuenow]="p.percent"
        [attr.aria-valuetext]="p.stage === 'processing' ? 'Обробка…' : null"
        aria-label="Прогрес імпорту Excel"
        aria-valuemax="100"
        aria-valuemin="0"
        class="h-1.5 rounded-full bg-[#E5E5E5] overflow-hidden"
        role="progressbar"
      >
        <div
          [class.bg-[#059669]]="p.stage === 'done'"
          [class.bg-[#171717]]="p.stage !== 'done'"
          [class.upload-animate-bar]="p.stage === 'processing'"
          [style.width.%]="p.percent"
          class="h-full transition-all duration-200"
        ></div>
      </div>

      <div class="flex items-center justify-between gap-2 text-xs text-[#737373]">
        <span>
          @if (p.stage === 'done') {
            Готово!
          } @else if (p.stage === 'processing') {
            Перевірка рядків і запис у базу…
          } @else {
            Передача файлу на сервер…
          }
        </span>
        <span class="font-mono shrink-0">{{ p.loadedKb }} / {{ p.totalKb }} КБ</span>
      </div>
    </div>
  `,
})
export class UploadProgressCard {
  readonly progress = input.required<ExcelImportProgress>();
}
