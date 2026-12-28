import {
  afterNextRender,
  Component,
  computed,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  output,
  viewChild,
} from '@angular/core';
import { RouterLink } from '@angular/router';
import {
  LucideChevronDown,
  LucideFileWarning,
  LucideLogOut,
  LucideMonitor,
} from '@lucide/angular';
import { AuthUserDto } from '../../models/auth.model';
import { getEnabledMenuItems, handleMenuNavKeydown } from '../../utils/menu-nav.util';

@Component({
  selector: 'app-account-menu',
  imports: [RouterLink, LucideChevronDown, LucideFileWarning, LucideLogOut, LucideMonitor],
  templateUrl: './account-menu.html',
  host: {
    class: 'relative flex items-center',
    'data-user-menu': '',
    '(document:click)': 'onDocumentClick($event)',
  },
})
export class AccountMenu {
  readonly user = input.required<AuthUserDto>();
  readonly displayName = input.required<string>();
  readonly roleLabel = input.required<string>();
  readonly loggingOut = input(false);
  readonly logoutRequested = output<void>();

  private readonly hostEl = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly triggerBtn = viewChild<ElementRef<HTMLButtonElement>>('triggerBtn');
  private readonly menuEl = viewChild<ElementRef<HTMLElement>>('menuEl');

  readonly menuId = 'account-dropdown-menu';
  readonly isOpen = linkedSignal({
    source: () => this.user().id,
    computation: () => false,
  });

  private readonly normalizedAvatarUrl = computed(() => {
    const raw = this.user().avatarUrl?.trim();
    if (!raw || !/^https:\/\//i.test(raw)) {
      return null;
    }
    return raw;
  });

  private readonly avatarSourceKey = computed(() => `${this.user().id}\0${this.normalizedAvatarUrl() ?? ''}`);

  readonly avatarLoadFailed = linkedSignal({
    source: this.avatarSourceKey,
    computation: () => false,
  });

  readonly userAvatarUrl = computed(() =>
    this.avatarLoadFailed() ? null : this.normalizedAvatarUrl(),
  );

  readonly userInitials = computed(() => {
    const source = this.displayName().trim();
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

  toggle(): void {
    this.isOpen.update((open) => !open);
  }

  close(restoreFocus = false): void {
    this.isOpen.set(false);
    if (restoreFocus) {
      this.focusTrigger();
    }
  }

  focusTrigger(): void {
    this.triggerBtn()?.nativeElement.focus();
  }

  onAvatarError(): void {
    this.avatarLoadFailed.set(true);
  }

  onLogoutClick(): void {
    this.isOpen.set(false);
    this.logoutRequested.emit();
  }

  onTriggerKeydown(event: KeyboardEvent): void {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      if (!this.isOpen()) {
        const direction = event.key;
        event.preventDefault();
        this.isOpen.set(true);
        afterNextRender(
          () => {
            const items = getEnabledMenuItems(this.menuEl()?.nativeElement);
            if (items.length === 0) {
              return;
            }
            (direction === 'ArrowDown' ? items[0] : items[items.length - 1]).focus();
          },
          { injector: this.injector },
        );
        return;
      }
      handleMenuNavKeydown(event, this.menuEl()?.nativeElement);
    }
  }

  onMenuKeydown(event: KeyboardEvent): void {
    handleMenuNavKeydown(event, this.menuEl()?.nativeElement);
  }

  onFocusOut(event: FocusEvent): void {
    if (!this.isOpen()) {
      return;
    }
    const nextTarget = event.relatedTarget as Node | null;
    if (nextTarget && !this.hostEl.nativeElement.contains(nextTarget)) {
      this.isOpen.set(false);
    }
  }

  onDocumentClick(event: MouseEvent): void {
    if (!this.isOpen()) {
      return;
    }
    const target = event.target as Node | null;
    if (!target || !this.hostEl.nativeElement.contains(target)) {
      this.isOpen.set(false);
    }
  }
}
