import { Component, computed, effect, HostListener, inject, signal } from '@angular/core';
import { toSignal } from '@angular/core/rxjs-interop';
import { NavigationEnd, Router, RouterLink, RouterLinkActive, RouterOutlet } from '@angular/router';
import { filter, map, startWith } from 'rxjs';
import {
  LucideChevronDown,
  LucideLayoutGrid,
  LucideLogOut,
  LucideScan,
  LucideTriangleAlert,
  LucideUpload,
  LucideUser,
  LucideX,
} from '@lucide/angular';
import { AssetImportService } from './services/asset-import.service';
import { AuthService } from './services/auth.service';
import { MobileChromeService } from './services/mobile-chrome.service';
import { BrandLogo } from './components/brand-logo/brand-logo';
import { ExcelImportModal } from './components/excel-import-modal/excel-import-modal';
import { ToastContainer } from './components/toast-container/toast-container';

@Component({
  selector: 'app-root',
  imports: [
    RouterOutlet,
    RouterLink,
    RouterLinkActive,
    BrandLogo,
    ExcelImportModal,
    ToastContainer,
    LucideChevronDown,
    LucideLayoutGrid,
    LucideLogOut,
    LucideScan,
    LucideTriangleAlert,
    LucideUpload,
    LucideUser,
    LucideX,
  ],
  templateUrl: './app.html',
  styleUrl: './app.css',
})
export class App {
  readonly authService = inject(AuthService);
  readonly assetImportService = inject(AssetImportService);
  readonly mobileChrome = inject(MobileChromeService);

  readonly userMenuOpen = signal(false);
  readonly logoutModalOpen = signal(false);
  readonly avatarLoadFailed = signal(false);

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
  readonly isCatalogTabActive = computed(
    () => this.currentPath() === '/catalog' || this.currentPath().startsWith('/catalog/'),
  );
  readonly isRejectedTabActive = computed(
    () => this.currentPath() === '/rejected' || this.currentPath().startsWith('/rejected/'),
  );
  readonly isInventoryTabActive = computed(
    () => this.currentPath() === '/inventory' || this.currentPath().startsWith('/inventory/'),
  );

  readonly mobileRouteTitle = computed(() => {
    if (this.isRejectedTabActive()) return 'Відхилені';
    if (this.isInventoryTabActive()) return 'Інвентаризація';
    return 'Каталог';
  });

  readonly userAvatarUrl = computed(() => {
    const url = this.authService.currentUser()?.avatarUrl?.trim();
    return url && !this.avatarLoadFailed() ? url : null;
  });

  constructor() {
    effect(() => {
      // Reset image fallback state whenever the authenticated user changes.
      this.authService.currentUser()?.avatarUrl;
      this.avatarLoadFailed.set(false);
    });
  }

  openExcelUploadModal(): void {
    this.userMenuOpen.set(false);
    this.assetImportService.openUploadModal();
  }

  toggleUserMenu(): void {
    this.userMenuOpen.update((open) => !open);
  }

  closeUserMenu(): void {
    this.userMenuOpen.set(false);
  }

  promptLogout(): void {
    this.userMenuOpen.set(false);
    this.logoutModalOpen.set(true);
  }

  cancelLogout(): void {
    if (this.authService.loggingOut()) return;
    this.logoutModalOpen.set(false);
  }

  confirmLogout(): void {
    this.logoutModalOpen.set(false);
    this.userMenuOpen.set(false);
    this.authService.logout();
  }

  onAvatarError(): void {
    this.avatarLoadFailed.set(true);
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
    if (this.logoutModalOpen()) {
      this.cancelLogout();
      return;
    }
    if (this.userMenuOpen()) {
      this.userMenuOpen.set(false);
    }
  }

  private normalizePath(url: string): string {
    return url.split('?')[0].split('#')[0];
  }
}
