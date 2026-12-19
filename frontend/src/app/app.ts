import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  HostListener,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { NavigationEnd, Router, RouterLink, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import {
  LucideBookOpen,
  LucideChevronDown,
  LucideFileWarning,
  LucideLogOut,
  LucideMonitor,
  LucideScanLine,
  LucideUpload,
  LucideX,
} from '@lucide/angular';
import { LedgerEntryService } from './services/ledger-entry.service';
import { AssetImportService } from './services/asset-import.service';
import { AuthService } from './services/auth.service';
import { MobileChromeService } from './services/mobile-chrome.service';
import { BrandLogo } from './components/brand-logo/brand-logo';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    BrandLogo,
    LucideBookOpen,
    LucideChevronDown,
    LucideFileWarning,
    LucideLogOut,
    LucideMonitor,
    LucideScanLine,
    LucideUpload,
    LucideX,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly authService = inject(AuthService);
  readonly ledgerService = inject(LedgerEntryService);
  readonly mobileChrome = inject(MobileChromeService);
  private readonly currentUserId = computed(() => this.authService.currentUser()?.id ?? null);
  private readonly injector = inject(Injector);
  private readonly desktopUserMenuBtn =
    viewChild<ElementRef<HTMLButtonElement>>('desktopUserMenuBtn');
  private readonly logoutDialog = viewChild<ElementRef<HTMLElement>>('logoutDialog');

  readonly userMenuOpen = signal(false);
  readonly logoutModalOpen = linkedSignal({
    source: this.currentUserId,
    computation: () => false,
  });
  readonly importingExcel = signal(false);
  readonly importNotice = signal<{
    kind: 'success' | 'warning' | 'error';
    message: string;
  } | null>(null);
  private readonly router = inject(Router);
  private readonly assetImportService = inject(AssetImportService);

  readonly currentPath = toSignal(
    this.router.events.pipe(
      filter((event): event is NavigationEnd => event instanceof NavigationEnd),
      map((event) => this.normalizePath(event.urlAfterRedirects)),
      startWith(this.normalizePath(this.router.url)),
    ),
    { initialValue: this.normalizePath(this.router.url) },
  );

  readonly showShellHeader = computed(() => this.currentPath() !== '/login');
  readonly isInventorySessionRoute = computed(() => /^\/inventory\/[^/]+/.test(this.currentPath()));
  readonly isInventoryTabActive = computed(
    () => this.currentPath() === '/inventory' || this.currentPath().startsWith('/inventory/'),
  );
  readonly isCatalogTabActive = computed(
    () => this.currentPath() === '/catalog' || this.currentPath().startsWith('/catalog/'),
  );
  readonly isRejectedTabActive = computed(
    () => this.currentPath() === '/rejected' || this.currentPath().startsWith('/rejected/'),
  );

  private readonly normalizedAvatarUrl = computed(() => {
    const raw = this.authService.currentUser()?.avatarUrl?.trim();
    if (!raw || !/^https:\/\//i.test(raw)) {
      return null;
    }
    return raw;
  });

  private readonly avatarSourceKey = computed(() => {
    const userId = this.authService.currentUser()?.id ?? '';
    const url = this.normalizedAvatarUrl() ?? '';
    return `${userId}\0${url}`;
  });

  readonly avatarLoadFailed = linkedSignal({
    source: this.avatarSourceKey,
    computation: () => false,
  });

  readonly userAvatarUrl = computed(() =>
    this.avatarLoadFailed() ? null : this.normalizedAvatarUrl(),
  );

  readonly userInitials = computed(() => {
    const source = this.authService.displayName().trim();
    if (!source) {
      return '?';
    }
    const parts = source.split(/[\s@._-]+/).filter((part) => part.length > 0);
    if (parts.length === 0) {
      return '?';
    }
    if (parts.length >= 2) {
      const first = Array.from(parts[0])[0] ?? '';
      const second = Array.from(parts[1])[0] ?? '';
      return (first + second).toUpperCase() || '?';
    }
    return Array.from(parts[0]).slice(0, 2).join('').toUpperCase() || '?';
  });

  onAvatarError(): void {
    this.avatarLoadFailed.set(true);
  }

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

  requestLogout(): void {
    this.userMenuOpen.set(false);
    this.logoutModalOpen.set(true);
    afterNextRender(
      () => {
        const dialog = this.logoutDialog()?.nativeElement;
        const cancelButton = dialog?.querySelector<HTMLButtonElement>(
          '[data-logout-cancel]:not(:disabled)',
        );
        (cancelButton ?? dialog)?.focus();
      },
      { injector: this.injector },
    );
  }

  onLogoutDialogTab(event: Event): void {
    if (!(event instanceof KeyboardEvent)) {
      return;
    }
    const dialog = this.logoutDialog()?.nativeElement;
    if (!dialog) {
      return;
    }
    const focusable = Array.from(
      dialog.querySelectorAll<HTMLButtonElement>(
        '[data-logout-close]:not(:disabled), [data-logout-cancel]:not(:disabled), [data-logout-confirm]:not(:disabled)',
      ),
    );
    if (focusable.length === 0) {
      event.preventDefault();
      dialog.focus();
      return;
    }
    const first = focusable[0];
    const last = focusable[focusable.length - 1];
    const active = document.activeElement as HTMLElement | null;

    if (event.shiftKey) {
      if (!active || active === first || active === dialog || !dialog.contains(active)) {
        event.preventDefault();
        last.focus();
      }
    } else if (!active || active === last || !dialog.contains(active)) {
      event.preventDefault();
      first.focus();
    }
  }

  cancelLogout(): void {
    if (this.authService.loggingOut()) {
      return;
    }
    this.logoutModalOpen.set(false);
    this.desktopUserMenuBtn()?.nativeElement.focus();
  }

  confirmLogout(): void {
    if (this.authService.loggingOut()) {
      return;
    }
    this.authService.logout();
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

  @HostListener('document:keydown.escape', ['$event'])
  onEscapeKey(event: Event): void {
    if (this.logoutModalOpen()) {
      event.stopImmediatePropagation();
      this.cancelLogout();
      return;
    }
    if (this.userMenuOpen()) {
      event.stopImmediatePropagation();
      this.userMenuOpen.set(false);
    }
  }

  private normalizePath(url: string): string {
    return url.split('?')[0].split('#')[0];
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
