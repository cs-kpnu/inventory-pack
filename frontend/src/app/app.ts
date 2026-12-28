import {
  afterNextRender,
  Component,
  computed,
  effect,
  ElementRef,
  HostListener,
  inject,
  Injector,
  linkedSignal,
  signal,
  viewChild,
} from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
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
import { AssetImportService } from './services/asset-import.service';
import { AssetRegistrationService } from './services/asset-registration.service';
import { AuthService } from './services/auth.service';
import { MobileChromeService } from './services/mobile-chrome.service';
import { PwaUpdateService } from './services/pwa-update.service';
import { ToastService } from './services/toast.service';
import { BackdropDismissDirective } from './directives/backdrop-dismiss.directive';
import { BrandLogo } from './components/brand-logo/brand-logo';
import { ExcelImportModal } from './components/excel-import-modal/excel-import-modal';
import { ToastContainer } from './components/toast-container/toast-container';

@Component({
  selector: 'app-root',
  imports: [
    BackdropDismissDirective,
    RouterOutlet,
    RouterLink,
    BrandLogo,
    ExcelImportModal,
    ToastContainer,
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
  readonly assetImportService = inject(AssetImportService);
  readonly mobileChrome = inject(MobileChromeService);
  private readonly pwaUpdate = inject(PwaUpdateService);
  private readonly toastService = inject(ToastService);
  private readonly registrationService = inject(AssetRegistrationService);
  private readonly currentUserId = computed(() => this.authService.currentUser()?.id ?? null);
  private readonly injector = inject(Injector);
  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly desktopUserMenuBtn =
    viewChild<ElementRef<HTMLButtonElement>>('desktopUserMenuBtn');
  private readonly logoutDialog = viewChild<ElementRef<HTMLElement>>('logoutDialog');

  readonly userMenuOpen = signal(false);
  readonly logoutModalOpen = linkedSignal({
    source: this.currentUserId,
    computation: () => false,
  });
  private readonly router = inject(Router);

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

  private previousUserId: string | null = null;

  constructor() {
    effect(() => {
      const userId = this.currentUserId();
      if (this.previousUserId !== null && userId !== this.previousUserId) {
        this.toastService.clearAll();
        this.registrationService.clearAll();
      }
      this.previousUserId = userId;
    });

    effect(() => {
      if (!this.showShellHeader()) {
        this.assetImportService.closeUploadModal();
      }
    });
  }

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
    this.assetImportService.closeUploadModal();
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
    if (this.assetImportService.uploadModalOpen() && this.authService.isAdmin()) {
      if (this.hostEl.nativeElement.querySelector('[data-import-error-dialog]')) {
        event.stopImmediatePropagation();
        this.assetImportService.closeUploadModal();
      }
      return;
    }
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
}
