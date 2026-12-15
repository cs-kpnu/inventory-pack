import { Component, input } from '@angular/core';

@Component({
  selector: 'app-brand-logo',
  host: {
    class: 'inline-flex shrink-0 items-center justify-center',
  },
  template: `
    <svg
      [attr.height]="size()"
      [attr.width]="size()"
      aria-hidden="true"
      class="block shrink-0"
      fill="none"
      viewBox="0 0 32 32"
      xmlns="http://www.w3.org/2000/svg"
    >
      @if (variant() === 'header') {
        <rect
          x="0.5"
          y="0.5"
          width="31"
          height="31"
          rx="6.5"
          fill="#2F3136"
          stroke="#44474E"
          stroke-width="1"
        />
      } @else {
        <rect width="32" height="32" rx="7" fill="#202124" />
      }
      <rect x="6" y="6" width="8" height="8" rx="1.6" stroke="#FFFFFF" stroke-width="2" />
      <rect x="9" y="9" width="2" height="2" rx="0.4" fill="#FFFFFF" />
      <rect x="18" y="6" width="8" height="8" rx="1.6" stroke="#FFFFFF" stroke-width="2" />
      <rect x="21" y="9" width="2" height="2" rx="0.4" fill="#FFFFFF" />
      <rect x="6" y="18" width="8" height="8" rx="1.6" stroke="#FFFFFF" stroke-width="2" />
      <rect x="9" y="21" width="2" height="2" rx="0.4" fill="#FFFFFF" />
      <rect x="17.5" y="17.5" width="9" height="9" rx="2" fill="#10B981" />
      <path
        d="M20 22.1L21.5 23.6L24.5 20.4"
        stroke="#202124"
        stroke-width="2"
        stroke-linecap="round"
        stroke-linejoin="round"
      />
    </svg>
  `,
})
export class BrandLogo {
  readonly size = input(24);
  readonly variant = input<'dark' | 'header'>('dark');
}
