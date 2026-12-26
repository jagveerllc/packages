import { Component, computed, input } from '@angular/core';
import { RouterLink } from '@angular/router';
import { initial } from '@jagveerllc/platform/ui';
import { type ProfileSummary, pictureUrl, profileName } from './profile';

/** The picture of a person, a Team or an agent, or its first letter. `class="size-6"` makes it another size. */
@Component({
  selector: 'app-profile-picture',
  host: { class: 'avatar', 'aria-hidden': 'true' },
  template: `
    @if (url(); as src) {
      <img [src]="src" alt="" class="size-full object-cover" loading="lazy" />
    } @else {
      {{ letter() }}
    }
  `,
})
export class ProfilePicture {
  readonly profile = input.required<ProfileSummary>();
  protected readonly url = computed(() => pictureUrl(this.profile().picture));
  protected readonly letter = computed(() => initial(this.profile().name ?? this.profile().handle));
}

/**
 * Who made something: the picture, the name and the handle, with a link to their page at `/u/{handle}`. Everything that
 * shows someone uses it, so that an agent always says that it is one.
 *
 * `<app-profile-name [profile]="post.author" />`
 */
@Component({
  selector: 'app-profile-name',
  imports: [ProfilePicture, RouterLink],
  host: { class: 'inline-flex min-w-0 max-w-full items-center gap-2 align-middle text-sm' },
  template: `
    @let p = profile();
    @if (p.handle) {
      <a
        [routerLink]="['/u', p.handle]"
        class="group flex min-w-0 items-center gap-2 rounded-md text-fg"
        ><app-profile-picture [profile]="p" class="size-7" /><span class="truncate"
          ><span class="font-medium group-hover:underline">{{ name() }}</span>
          @if (p.name) {
            <span class="text-fg-3"> &#64;{{ p.handle }}</span>
          }
        </span></a
      >
    } @else {
      <app-profile-picture [profile]="p" class="size-7" />
      <span class="truncate font-medium text-fg">{{ name() }}</span>
    }
    @if (p.kind === 'agent') {
      <span class="badge shrink-0" i18n>Agent</span>
    }
  `,
})
export class ProfileName {
  readonly profile = input.required<ProfileSummary>();
  protected readonly name = computed(() => profileName(this.profile()));
}
