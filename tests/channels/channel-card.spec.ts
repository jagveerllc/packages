import { HttpTestingController } from '@angular/common/http/testing';
import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { ChannelCard, type ChannelEvent, type ChannelFormat } from '@jagveerllc/platform/channels';
import {
  StubAuthProvider,
  provideStubAuth,
  provideTestApi,
  provideTestConfig,
} from '@jagveerllc/platform/testing';
import { ConfirmOutletComponent, ToastService } from '@jagveerllc/platform/ui';

const PATH = '/api/workspaces/engines/channel';
const SLACK = {
  format: 'slack',
  addressHint: 'hooks.slack.com/…/x9Kq',
  events: ['mention'],
  enabled: true,
  secret: null as string | null,
  lastPostedAt: null as string | null,
  lastFailedAt: null as string | null,
  lastError: null as string | null,
};
const SIGNED = {
  ...SLACK,
  format: 'signed',
  addressHint: 'engines.example.com/…/hook',
  secret: 'whsec_c2VjcmV0',
};

@Component({
  imports: [ChannelCard, ConfirmOutletComponent],
  template: `
    <app-channel-card
      heading="Post to a channel"
      [path]="path"
      [events]="events"
      [formats]="formats"
    >
      Tell a channel when somebody needs you.
    </app-channel-card>
    <app-confirm-outlet />
  `,
})
class Host {
  readonly path = PATH;
  formats: readonly ChannelFormat[] = ['slack', 'teams', 'signed'];
  events: ChannelEvent[] = [
    { id: 'mention', label: 'Mentions', hint: 'Somebody names you.' },
    { id: 'reply', label: 'Replies' },
  ];
}

/** The card once the server has answered with this channel. */
async function open(channel: object | null, { events, formats }: Partial<Host> = {}) {
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      provideTestConfig(),
      provideStubAuth(new StubAuthProvider().signIn()),
      provideTestApi(),
    ],
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  const fixture = TestBed.createComponent(Host);
  if (events) fixture.componentInstance.events = events;
  if (formats) fixture.componentInstance.formats = formats;
  // A form that isn't in the document doesn't submit.
  document.body.append(fixture.nativeElement);
  const backend = TestBed.inject(HttpTestingController);
  const el = fixture.nativeElement as HTMLElement;
  const get = <T extends HTMLElement>(id: string) =>
    el.querySelector<T>(`[data-testid="${id}"]`) as T;
  const card = {
    el,
    get,
    /** The next request, which has to be this one. */
    asked: (method: string, path = '') => backend.expectOne({ method, url: PATH + path }),
    nothingAsked: () => backend.verify(),
    settle: () => fixture.whenStable(),
    toasts: () =>
      TestBed.inject(ToastService)
        .toasts()
        .map((toast) => toast.message),
    click: async (id: string) => {
      get(id).click();
      await fixture.whenStable();
    },
    pick: async (format: string) => {
      const select = get<HTMLSelectElement>('channel-format');
      select.value = format;
      select.dispatchEvent(new Event('change'));
      await fixture.whenStable();
    },
    enter: async (address: string) => {
      const field = get<HTMLInputElement>('channel-address');
      field.value = address;
      field.dispatchEvent(new Event('input'));
      await fixture.whenStable();
    },
  };
  await fixture.whenStable();
  card.asked('GET').flush(channel, channel ? {} : { status: 204, statusText: 'No Content' });
  await fixture.whenStable();
  return card;
}

describe('ChannelCard', () => {
  afterEach(() => {
    document.body.replaceChildren();
    vi.restoreAllMocks();
  });

  it('connects a channel with everything that can be posted', async () => {
    const card = await open(null);
    expect(card.get('channel-save').textContent).toContain('Connect');
    expect(card.get('channel-test')).toBeNull();
    await card.enter('  https://hooks.slack.com/services/T0/B0/x9Kq ');
    await card.click('channel-save');

    const request = card.asked('PUT');
    expect(request.request.body).toEqual({
      format: 'slack',
      address: 'https://hooks.slack.com/services/T0/B0/x9Kq',
      events: ['mention', 'reply'],
      enabled: true,
    });
    request.flush({ ...SLACK, events: ['mention', 'reply'] });
    await card.settle();
    expect(card.toasts()).toEqual(['Connected. Send a test to see it arrive.']);
    // The address is a secret: it isn't shown again.
    expect(card.get<HTMLInputElement>('channel-address').value).toBe('');
    expect(card.el.textContent).toContain('Posting to hooks.slack.com/…/x9Kq');
    expect(card.get('channel-last-posted').textContent).toContain('Nothing has been posted yet.');
  });

  it('leaves out of a new channel what the person has to choose', async () => {
    const events = [
      { id: 'mention', label: 'Mentions' },
      { id: 'private', label: 'What only the team can read', off: true },
    ];
    const card = await open(null, { events });
    expect(card.get<HTMLInputElement>('channel-event-mention').checked).toBe(true);
    expect(card.get<HTMLInputElement>('channel-event-private').checked).toBe(false);
  });

  it('asks about the only event when the person has to choose it', async () => {
    const card = await open(null, { events: [{ id: 'private', label: 'Team posts', off: true }] });
    expect(card.get<HTMLInputElement>('channel-event-private').checked).toBe(false);
  });

  it('asks only for an address when there is one place to post to', async () => {
    const card = await open(null, { formats: ['signed'] });
    expect(card.get('channel-format')).toBeNull();
    await card.enter('https://engines.example.com/hook');
    await card.click('channel-save');
    expect(card.asked('PUT').request.body).toMatchObject({ format: 'signed' });
  });

  it('changes what is posted without asking for the address again', async () => {
    const card = await open(SLACK);
    expect(card.get<HTMLInputElement>('channel-event-mention').checked).toBe(true);
    await card.click('channel-event-mention');
    await card.click('channel-event-reply');
    await card.click('channel-enabled');
    await card.click('channel-save');

    const request = card.asked('PUT');
    expect(request.request.body).toEqual({
      format: 'slack',
      address: null,
      events: ['reply'],
      enabled: false,
    });
    request.flush({ ...SLACK, events: ['reply'], enabled: false });
    await card.settle();
    expect(card.toasts()).toEqual(['Saved.']);
  });

  it('asks for an address when the kind of channel changes', async () => {
    const card = await open(SLACK);
    expect(card.el.textContent).toContain('Posting to');
    await card.pick('teams');
    expect(card.el.textContent).not.toContain('Posting to');
    expect(card.el.textContent).toContain('open Workflows');
  });

  it('says beside the address why it was refused, and keeps it', async () => {
    const card = await open(null);
    await card.enter('http://hooks.example.com/1');
    await card.click('channel-save');
    card
      .asked('PUT')
      .flush(
        { type: 'channel-address', detail: 'Enter an address that starts with https://.' },
        { status: 400, statusText: 'Bad Request' }
      );
    await card.settle();

    const field = card.get<HTMLInputElement>('channel-address');
    expect(card.get('channel-refused').textContent).toContain('starts with https://');
    expect(field.getAttribute('aria-describedby')).toContain(card.get('channel-refused').id);
    expect(field.value).toBe('http://hooks.example.com/1');
    expect(document.activeElement).toBe(field);
    expect(card.toasts()).toEqual([]);
    await card.enter('https://hooks.example.com/1');
    expect(card.get('channel-refused')).toBeNull();
  });

  it('sends one request at a time', async () => {
    const card = await open(SLACK);
    await card.click('channel-save');
    await card.click('channel-test');
    expect(card.get('channel-save').getAttribute('aria-disabled')).toBe('true');
    card.asked('PUT').flush(SLACK);
    card.nothingAsked();
  });

  it('shows what came of a test', async () => {
    const card = await open(SLACK);
    await card.click('channel-test');
    card.asked('POST', '/test').flush({
      ...SLACK,
      enabled: false,
      lastFailedAt: new Date().toISOString(),
      lastError: 'The channel answered 410. Nothing more is posted there.',
    });
    await card.settle();
    expect(card.get('channel-last-error').textContent).toContain('The channel answered 410.');
    expect(card.get<HTMLInputElement>('channel-enabled').checked).toBe(false);
    expect(card.toasts()).toEqual([]);

    await card.click('channel-test');
    card.asked('POST', '/test').flush({ ...SLACK, lastPostedAt: new Date().toISOString() });
    await card.settle();
    expect(card.get('channel-last-error')).toBeNull();
    expect(card.get('channel-last-posted').textContent).toContain('Last post');
    expect(card.toasts()).toEqual(['The test went through.']);
  });

  it('posts again once a channel that was turned off has a new address', async () => {
    const card = await open({ ...SLACK, enabled: false });
    expect(card.get<HTMLInputElement>('channel-enabled').checked).toBe(false);
    await card.enter('https://hooks.slack.com/services/T0/B0/new1');
    expect(card.get<HTMLInputElement>('channel-enabled').checked).toBe(true);
    await card.click('channel-save');
    expect(card.asked('PUT').request.body).toMatchObject({ enabled: true });
  });

  it('keeps what the person has not saved when they send a test', async () => {
    const card = await open(SLACK);
    await card.click('channel-event-reply');
    await card.click('channel-test');
    card.asked('POST', '/test').flush({ ...SLACK, lastPostedAt: new Date().toISOString() });
    await card.settle();
    expect(card.get<HTMLInputElement>('channel-event-reply').checked).toBe(true);
  });

  it('has a secret for a server of their own, and makes a new one after a question', async () => {
    const card = await open(SIGNED);
    expect(card.get<HTMLInputElement>('channel-secret-value').value).toBe('whsec_c2VjcmV0');
    await card.click('channel-renew');
    card.nothingAsked();
    await card.click('confirm');
    card.asked('POST', '/secret').flush({ ...SIGNED, secret: 'whsec_bmV3' });
    await card.settle();
    expect(card.get<HTMLInputElement>('channel-secret-value').value).toBe('whsec_bmV3');
    expect(card.toasts()).toEqual(['There is a new secret. The old one no longer works.']);
  });

  it('says so when the secret can’t be read any more', async () => {
    const card = await open({ ...SIGNED, secret: null });
    expect(card.el.textContent).toContain('Make a new one.');
    expect(card.get('channel-renew')).not.toBeNull();
  });

  it('disconnects after a question', async () => {
    const card = await open(SLACK);
    await card.click('channel-remove');
    card.nothingAsked();
    await card.click('confirm');
    card.asked('DELETE').flush(null, { status: 204, statusText: 'No Content' });
    await card.settle();
    expect(card.get('channel-save').textContent).toContain('Connect');
    expect(card.get('channel-remove')).toBeNull();
    expect(card.toasts()).toEqual(['Disconnected.']);
  });

  it('doesn’t ask what to post when there is one answer', async () => {
    const card = await open(null, { events: [{ id: 'mention', label: 'Mentions' }] });
    expect(card.el.querySelector('fieldset')).toBeNull();
    await card.enter('https://hooks.example.com/1');
    await card.click('channel-save');
    expect(card.asked('PUT').request.body).toMatchObject({ events: ['mention'] });
  });
});

describe('ChannelCard that could not load', () => {
  afterEach(() => vi.restoreAllMocks());

  it('says why and tries again', async () => {
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideTestConfig(),
        provideStubAuth(new StubAuthProvider().signIn()),
        provideTestApi(),
      ],
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const fixture = TestBed.createComponent(Host);
    const el = fixture.nativeElement as HTMLElement;
    const backend = TestBed.inject(HttpTestingController);
    await fixture.whenStable();
    backend
      .expectOne(PATH)
      .flush({ detail: 'Ask an Owner.' }, { status: 403, statusText: 'Forbidden' });
    await fixture.whenStable();
    expect(el.querySelector('[role=alert]')!.textContent).toContain('Ask an Owner.');
    expect(el.querySelector('form')).toBeNull();
    el.querySelector<HTMLButtonElement>('app-load-error button')!.click();
    backend.expectOne(PATH).flush(SLACK);
    await fixture.whenStable();
    expect(el.querySelector('form')).not.toBeNull();
  });
});
