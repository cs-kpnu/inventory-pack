import { Injectable, signal } from '@angular/core';

@Injectable({
  providedIn: 'root',
})
export class MobileChromeService {
  private readonly darkBottomNavState = signal(false);

  /**
   * True when an active mobile camera scanning screen is displayed and the
   * persistent mobile bottom navigation bar should switch to its low-glare dark surface.
   */
  readonly darkBottomNav = this.darkBottomNavState.asReadonly();

  setDarkBottomNav(active: boolean): void {
    this.darkBottomNavState.set(active);
  }
}
