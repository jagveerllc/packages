import {
  Component,
  type ElementRef,
  Injector,
  afterNextRender,
  booleanAttribute,
  computed,
  inject,
  input,
  signal,
  viewChild,
} from '@angular/core';
import { errorMessage } from '@jagveerllc/platform/http';
import { HomeScreen, Workspaces, homeScreenLabel } from '@jagveerllc/platform/shell';
import { Announcer } from '@jagveerllc/platform/ui';
import { NotificationChoices } from './notification-choices';
import { PushDevice } from './push-device';
import { notificationWords } from './words';

/**
 * What the person hears about, and where. A page of the settings, for an app that has {@link NotificationsPage}:
 *
 * `{ path: 'settings/notifications', title: 'Notifications', component: NotificationSettings, data: { choices: true } }`
 */
@Component({
  selector: 'app-notification-settings',
  imports: [NotificationChoices],
  template: `
    <div class="page-header">
      <div>
        <h1 class="page-title">{{ words.title }}</h1>
        <p class="page-subtitle">{{ words.settingsSubtitle }}</p>
      </div>
    </div>
    <div class="space-y-6">
      @if (choices()) {
        <section class="card" aria-labelledby="notification-choices">
          <h2 class="card-title mb-4" id="notification-choices">{{ words.choices }}</h2>
          <app-notification-choices />
        </section>
      }
      @if (device(); as text) {
        <section class="card" aria-labelledby="notification-device">
          <h2 class="card-title" id="notification-device">{{ words.device }}</h2>
          <div class="mt-1 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
            <p class="min-w-0 flex-1 basis-64 text-sm text-fg-2" data-testid="notification-device">
              {{ text }}
            </p>
            @if (push.state() === 'off' || push.state() === 'on') {
              <button
                #button
                type="button"
                class="btn btn-secondary"
                [attr.aria-disabled]="turning() || null"
                (click)="turn()"
                data-testid="notification-device-turn"
              >
                {{ push.state() === 'on' ? words.deviceStop : words.deviceStart }}
              </button>
            } @else if (push.state() === 'install' && homeScreen.possible()) {
              <button
                type="button"
                class="btn btn-secondary"
                (click)="homeScreen.add()"
                data-testid="notification-home-screen"
              >
                {{ homeScreenLabel }}
              </button>
            }
          </div>
          @if (failed(); as text) {
            <p class="field-error" role="alert">{{ text }}</p>
          }
        </section>
      }
      @if (email) {
        <section class="card" aria-labelledby="notification-email">
          <h2 class="card-title" id="notification-email">{{ words.email }}</h2>
          <p class="mt-1 text-sm text-fg-2">
            {{ words.emailText }}
            <a class="link" rel="noreferrer" [href]="email" data-testid="notification-email">{{
              words.emailLink
            }}</a>
          </p>
        </section>
      }
    </div>
  `,
})
export class NotificationSettings {
  /** Whether the server has kinds of notifications to choose from. */
  readonly choices = input(false, { transform: booleanAttribute });

  protected readonly push = inject(PushDevice);
  protected readonly homeScreen = inject(HomeScreen);
  protected readonly homeScreenLabel = homeScreenLabel();
  protected readonly words = notificationWords();
  /** Where the account center keeps what they get by email, from every app. */
  protected readonly email = inject(Workspaces).accountUrl('email');
  protected readonly device = computed(() => this.words.deviceStates[this.push.state()]);
  protected readonly turning = signal(false);
  protected readonly failed = signal('');
  private readonly announcer = inject(Announcer);
  private readonly injector = inject(Injector);
  private readonly button = viewChild<ElementRef<HTMLElement>>('button');

  protected async turn(): Promise<void> {
    if (this.turning()) return;
    this.failed.set('');
    this.turning.set(true);
    const before = this.push.state();
    try {
      await (before === 'on' ? this.push.turnOff() : this.push.turnOn());
      const state = this.push.state();
      if (state !== before)
        this.announcer.announce(state === 'off' ? this.words.deviceStopped : this.device());
      // Without a permission the button is gone, and the focus would be too.
      afterNextRender(() => this.button()?.nativeElement.focus(), { injector: this.injector });
    } catch (error) {
      this.failed.set(errorMessage(error, { other: this.words.deviceFailed }));
    } finally {
      this.turning.set(false);
    }
  }
}
