import { Component, HostListener, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import { LucideChevronDown, LucideLogOut, LucideUpload, LucideX } from '@lucide/angular';
import { LedgerEntryService } from './services/ledger-entry.service';
import { AssetImportService } from './services/asset-import.service';
import { AuthService } from './services/auth.service';
import { BrandLogo } from './components/brand-logo/brand-logo';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    BrandLogo,
    LucideChevronDown,
    LucideLogOut,
    LucideUpload,
    LucideX,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly authService = inject(AuthService);
  readonly ledgerService = inject(LedgerEntryService);
  readonly userMenuOpen = signal(false);
  readonly importingExcel = signal(false);
  readonly importNotice = signal<{
    kind: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  private readonly router = inject(Router);
  private readonly assetImportService = inject(AssetImportService);

  readonly showShellHeader = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => !this.isLoginPath(event.urlAfterRedirects)),
      startWith(!this.isLoginPath(this.router.url)),
    ),
    { initialValue: !this.isLoginPath(this.router.url) },
  );

  uploadExcel(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';

    if (!file) return;

    if (!file.name.toLowerCase().endsWith('.xlsx')) {
      this.importNotice.set({
        kind: 'error',
        message: 'Виберіть файл Excel у форматі .xlsx.',
      });
      return;
    }

    this.importingExcel.set(true);
    this.importNotice.set(null);

    this.assetImportService.importExcel(file).subscribe({
      next: (result) => {
        this.importingExcel.set(false);
        this.ledgerService.resetAfterImport();

        const kind = result.rejectedRows > 0 ? 'warning' : 'success';
        this.importNotice.set({
          kind,
          message: `Імпортовано рядків: ${result.importedLedgerEntries}. Відхилено: ${result.rejectedRows}.`,
        });
      },
      error: (error: unknown) => {
        this.importingExcel.set(false);
        this.importNotice.set({
          kind: 'error',
          message: this.getImportErrorMessage(error),
        });
      },
    });
  }

  dismissImportNotice(): void {
    this.importNotice.set(null);
  }

  toggleUserMenu(): void {
    this.userMenuOpen.update((open) => !open);
  }

  closeUserMenu(): void {
    this.userMenuOpen.set(false);
  }

  logout(): void {
    this.userMenuOpen.set(false);
    this.authService.logout();
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent): void {
    if (!this.userMenuOpen()) {
      return;
    }
    const target = event.target as HTMLElement | null;
    if (!target?.closest('[data-user-menu]')) {
      this.userMenuOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscapeKey(): void {
    if (this.userMenuOpen()) {
      this.userMenuOpen.set(false);
    }
  }

  private isLoginPath(url: string): boolean {
    const path = url.split('?')[0].split('#')[0];
    return path === '/login';
  }

  private getImportErrorMessage(error: unknown): string {
    if (!(error instanceof HttpErrorResponse)) {
      return 'Не вдалося імпортувати файл.';
    }

    if (error.status === 403) {
      return 'Імпорт Excel доступний лише адміністраторам.';
    }

    if (error.status === 409) {
      return 'Дані вже імпортовано. Повторний імпорт не підтримується.';
    }

    if (error.status === 415) {
      return 'Сервер підтримує лише файли Excel у форматі .xlsx.';
    }

    if (error.status === 0) {
      return 'Не вдалося зв’язатися із сервером. Перевірте з’єднання та спробуйте ще раз.';
    }

    const detail = error.error?.detail;
    return typeof detail === 'string' && detail.length > 0
      ? detail
      : 'Не вдалося імпортувати файл. Перевірте файл і спробуйте ще раз.';
  }
}
