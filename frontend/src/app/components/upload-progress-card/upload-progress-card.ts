import { Component, input } from '@angular/core';
import { LucideFile } from '@lucide/angular';
import { ExcelImportProgress } from '../../services/asset-import.service';

@Component({
  selector: 'app-upload-progress-card',
  imports: [LucideFile],
  template: `
    <div class="rounded-md border border-[#E5E5E5] bg-[#FAFAFA] p-4 space-y-2.5 text-left">
      <div class="flex items-center justify-between gap-2 text-sm">
        <span class="font-medium text-[#171717] truncate flex items-center gap-2 min-w-0">
          <svg [size]="16" class="shrink-0 text-[#525252]" lucideFile></svg>
          <span class="truncate">{{ progress().fileName }}</span>
        </span>
        <span class="font-mono text-[13px] font-semibold text-[#171717] shrink-0">
          @if (progress().stage === 'done') {
            100%
          } @else if (progress().stage === 'processing') {
            Обробка…
          } @else {
            {{ progress().percent }}%
          }
        </span>
      </div>

      <div class="h-1.5 rounded-full bg-[#E5E5E5] overflow-hidden">
        <div
          [class]="
            progress().stage === 'done'
              ? 'bg-[#059669]'
              : progress().stage === 'processing'
                ? 'bg-[#171717] d3-animate-bar'
                : 'bg-[#171717]'
          "
          [style.width.%]="progress().percent"
          class="h-full transition-all duration-200"
        ></div>
      </div>

      <div class="flex items-center justify-between text-xs text-[#737373]">
        <span>
          @if (progress().stage === 'done') {
            Готово!
          } @else if (progress().stage === 'processing') {
            Перевірка рядків і запис у базу…
          } @else {
            Передача файлу на сервер…
          }
        </span>
        <span class="font-mono">{{ progress().loadedKb }} / {{ progress().totalKb }} КБ</span>
      </div>
    </div>
  `,
})
export class UploadProgressCard {
  readonly progress = input.required<ExcelImportProgress>();
}
