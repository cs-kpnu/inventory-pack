import { Component, input, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideMonitor } from '@lucide/angular';

@Component({
  selector: 'app-desktop-only-gate',
  imports: [RouterLink, LucideMonitor],
  templateUrl: './desktop-only-gate.html',
  host: {
    class: 'flex-1 flex flex-col min-h-0 overflow-hidden',
  },
})
export class DesktopOnlyGate {
  readonly heading = input.required<string>();
  readonly description = input.required<string>();
  readonly bypassLabel = input<string>('Все одно відкрити');

  readonly bypassed = signal(false);

  openAnyway(): void {
    this.bypassed.set(true);
  }
}
