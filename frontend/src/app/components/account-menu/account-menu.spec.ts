import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { AuthUserDto } from '../../models/auth.model';
import { AccountMenu } from './account-menu';

@Component({
  imports: [AccountMenu],
  template: `
    <div data-outside>Outside</div>
    <app-account-menu
      (logoutRequested)="logoutCount = logoutCount + 1"
      [displayName]="displayName()"
      [loggingOut]="loggingOut()"
      [roleLabel]="roleLabel()"
      [user]="user()"
    />
  `,
})
class TestHost {
  readonly user = signal<AuthUserDto>({
    id: 'user-1',
    email: 'admin@kpnu.edu.ua',
    displayName: 'Пусьок Олександр',
    role: 'Admin',
    avatarUrl: 'https://lh3.googleusercontent.com/a/test-avatar',
  });
  readonly displayName = signal('Пусьок Олександр');
  readonly roleLabel = signal('Адміністратор');
  readonly loggingOut = signal(false);
  logoutCount = 0;
}

describe('AccountMenu', () => {
  it('renders avatar with fallback initials, omits duplicate displayName in menu, handles keyboard nav/outside click, and emits logoutRequested', () => {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideRouter([])],
    });

    const fixture = TestBed.createComponent(TestHost);
    document.body.appendChild(fixture.nativeElement);
    try {
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const trigger = el.querySelector<HTMLButtonElement>('[data-user-menu] button')!;

      expect(trigger.getAttribute('aria-haspopup')).toBe('menu');
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
      expect(trigger.textContent).toContain('Пусьок Олександр');

      // Avatar image renders with no-referrer
      const img = trigger.querySelector<HTMLImageElement>('img')!;
      expect(img.getAttribute('src')).toBe('https://lh3.googleusercontent.com/a/test-avatar');
      expect(img.getAttribute('referrerpolicy')).toBe('no-referrer');

      // Image error falls back gracefully to initials circle
      img.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(trigger.querySelector('img')).toBeNull();
      expect(trigger.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('ПО');

      // ArrowDown opens dropdown without duplicating displayName and focuses first visible item
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      fixture.detectChanges();
      expect(trigger.getAttribute('aria-expanded')).toBe('true');

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      expect(menu.textContent).not.toContain('Пусьок Олександр');
      expect(menu.textContent).toContain('admin@kpnu.edu.ua');
      expect(menu.textContent).toContain('Адміністратор');

      const rejectedLink = menu.querySelector<HTMLAnchorElement>('a[role="menuitem"]')!;
      const logoutBtn = menu.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;
      expect(rejectedLink.className).toContain('md:hidden');
      expect(rejectedLink.textContent).toContain('Відхилені рядки');
      expect(document.activeElement).toBe(rejectedLink);

      // Keyboard navigation cycles items inside menu
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(rejectedLink);
      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);

      // Clicking outside closes the menu
      el.querySelector<HTMLElement>('[data-outside]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).toBeNull();

      // Clicking logout closes menu and emits logoutRequested
      trigger.click();
      fixture.detectChanges();
      el.querySelector<HTMLButtonElement>('button[role="menuitem"]')!.click();
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).toBeNull();
      expect(fixture.componentInstance.logoutCount).toBe(1);

      // Changing user id resets open state cleanly
      trigger.click();
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).not.toBeNull();
      fixture.componentInstance.user.set({
        ...fixture.componentInstance.user(),
        id: 'user-2',
      });
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).toBeNull();
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('skips hidden md:hidden item during keyboard navigation on desktop and focuses visible logout item', async () => {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideRouter([])],
    });

    const fixture = TestBed.createComponent(TestHost);
    document.body.appendChild(fixture.nativeElement);
    try {
      fixture.detectChanges();
      const el = fixture.nativeElement as HTMLElement;
      const trigger = el.querySelector<HTMLButtonElement>('[data-user-menu] button')!;

      trigger.click();
      fixture.detectChanges();

      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const rejectedLink = menu.querySelector<HTMLAnchorElement>('a[role="menuitem"]')!;
      const logoutBtn = menu.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;

      // Simulate desktop CSS hiding the md:hidden item
      rejectedLink.style.display = 'none';

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowUp', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'Home', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);

      menu.dispatchEvent(new KeyboardEvent('keydown', { key: 'End', bubbles: true, cancelable: true }));
      expect(document.activeElement).toBe(logoutBtn);

      // Opening menu via ArrowDown focuses the first visible item after render
      trigger.click();
      fixture.detectChanges();
      trigger.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }));
      fixture.detectChanges();
      await fixture.whenStable();

      const reopenedMenu = el.querySelector<HTMLElement>('[role="menu"]')!;
      expect(document.activeElement).toBe(
        reopenedMenu.querySelector<HTMLAnchorElement>('a[role="menuitem"]'),
      );
    } finally {
      fixture.nativeElement.remove();
    }
  });

  it('rejects non-HTTPS avatarUrl, resets avatarLoadFailed on avatarUrl change, handles initials edge cases, and handles focusout', () => {
    TestBed.configureTestingModule({
      imports: [TestHost],
      providers: [provideRouter([])],
    });

    const fixture = TestBed.createComponent(TestHost);
    document.body.appendChild(fixture.nativeElement);
    try {
      const host = fixture.componentInstance;
      const el = fixture.nativeElement as HTMLElement;
      fixture.detectChanges();

      const trigger = el.querySelector<HTMLButtonElement>('[data-user-menu] button')!;

      // Non-HTTPS avatarUrl values fall back to initials
      for (const badUrl of ['http://example.com/avatar.png', 'javascript:alert(1)']) {
        host.user.set({ ...host.user(), avatarUrl: badUrl });
        fixture.detectChanges();
        expect(trigger.querySelector('img')).toBeNull();
        expect(trigger.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('ПО');
      }

      // Single-word and empty displayName initials
      host.displayName.set('admin');
      fixture.detectChanges();
      expect(trigger.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('AD');

      host.displayName.set('   ');
      fixture.detectChanges();
      expect(trigger.querySelector('[data-avatar-initials]')?.textContent?.trim()).toBe('?');

      // Failing image switches to initials; changing avatarUrl resets avatarLoadFailed and renders new image
      host.displayName.set('Пусьок Олександр');
      host.user.set({ ...host.user(), avatarUrl: 'https://lh3.googleusercontent.com/a/first' });
      fixture.detectChanges();
      const firstImg = trigger.querySelector<HTMLImageElement>('img')!;
      firstImg.dispatchEvent(new Event('error'));
      fixture.detectChanges();
      expect(trigger.querySelector('img')).toBeNull();

      host.user.set({ ...host.user(), avatarUrl: 'https://lh3.googleusercontent.com/a/second' });
      fixture.detectChanges();
      expect(trigger.querySelector<HTMLImageElement>('img')?.getAttribute('src')).toBe(
        'https://lh3.googleusercontent.com/a/second',
      );

      // focusout keeps menu open when moving focus inside menu, closes when moving outside
      trigger.click();
      fixture.detectChanges();
      const menu = el.querySelector<HTMLElement>('[role="menu"]')!;
      const logoutBtn = menu.querySelector<HTMLButtonElement>('button[role="menuitem"]')!;
      const outside = el.querySelector<HTMLElement>('[data-outside]')!;

      trigger.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: logoutBtn }));
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).not.toBeNull();

      logoutBtn.dispatchEvent(new FocusEvent('focusout', { bubbles: true, relatedTarget: outside }));
      fixture.detectChanges();
      expect(el.querySelector('[role="menu"]')).toBeNull();
    } finally {
      fixture.nativeElement.remove();
    }
  });
});
