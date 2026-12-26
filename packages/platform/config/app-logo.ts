import { Component, inject } from '@angular/core';
import { PLATFORM_CONFIG } from './host';

/** The instance's logo, else the app's `favicon.svg`. Size it with classes: `<app-logo class="size-7" />`. */
@Component({
  selector: 'app-logo',
  host: { class: 'inline-block shrink-0' },
  template: `<img class="block size-full object-contain" [src]="logo" alt="" />`,
})
export class AppLogo {
  protected readonly logo = inject(PLATFORM_CONFIG).customization.branding.logo ?? '/favicon.svg';
}
