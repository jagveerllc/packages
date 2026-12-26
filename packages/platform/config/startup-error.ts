/**
 * Renders a minimal "can't reach the server" screen when the runtime config
 * can't be loaded, so the user never sees a blank page.
 *
 * Built with DOM APIs (no inline script or style attributes) so it works under
 * a strict Content-Security-Policy. Styles live in `styles.css` under
 * `.startup-error`.
 */
export function renderStartupError(
  host: HTMLElement,
  detail: string,
  doc: Document = host.ownerDocument
): void {
  const container = doc.createElement('main');
  container.className = 'startup-error';
  container.setAttribute('role', 'alert');

  const card = doc.createElement('div');
  card.className = 'startup-error__card';

  const title = doc.createElement('h1');
  title.className = 'startup-error__title';
  title.textContent = $localize`Can't reach the server`;

  const message = doc.createElement('p');
  message.className = 'startup-error__message';
  message.textContent = $localize`The app could not load its configuration. Check that the backend is running and reachable, then try again.`;

  const details = doc.createElement('p');
  details.className = 'startup-error__detail';
  details.textContent = detail;

  const retry = doc.createElement('button');
  retry.type = 'button';
  retry.className = 'startup-error__retry';
  retry.textContent = $localize`Try again`;
  retry.addEventListener('click', () => doc.defaultView?.location.reload());

  const name = doc.head.querySelector<HTMLMetaElement>('meta[name="application-name"]')?.content;
  if (name) {
    const brand = doc.createElement('p');
    brand.textContent = name;
    card.append(brand);
  }
  card.append(title, message, details, retry);
  container.append(card);
  host.replaceChildren(container);
}
