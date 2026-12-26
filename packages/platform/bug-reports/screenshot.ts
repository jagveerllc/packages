/** `BugReport.MaxScreenshot` of Jagveer.Platform.Contracts. */
const MAX_BYTES = 500 * 1024;
const MAX_WIDTH = 1600;
/** Of each file of the page, and of the whole picture, in milliseconds. */
const FILE_PATIENCE = 5_000;
const PATIENCE = 20_000;

/**
 * What the window shows, as the `data:` address of a JPEG, or null when it can't be drawn. A browser gives no page its own
 * picture without asking the person first, so the page is drawn again from its elements. What another site's frame shows,
 * such as a game, stays empty.
 *
 * @param without What isn't in the picture, as a selector.
 */
export async function takeScreenshot(document: Document, without: string): Promise<string | null> {
  const late = new Promise<null>((resolve) => setTimeout(resolve, PATIENCE, null));
  return Promise.race([draw(document, without).catch(() => null), late]);
}

async function draw(document: Document, without: string): Promise<string | null> {
  const window = document.defaultView!;
  const { domToCanvas } = await import('modern-screenshot');
  // What the person clicked is on the screen before the browser is busy with this.
  await new Promise((shown) => window.requestAnimationFrame(() => setTimeout(shown)));
  const root = document.documentElement;
  const { innerWidth: width, innerHeight: height, scrollX, scrollY } = window;
  const canvas = await domToCanvas(root, {
    width,
    height,
    scale: Math.min(window.devicePixelRatio, 2, MAX_WIDTH / width),
    backgroundColor: background(window, [document.body, root]),
    // The picture starts where the window does. Not with a transform, under which nothing is sticky or fixed.
    style: { marginTop: `${-scrollY}px`, marginLeft: `${-scrollX}px` },
    filter: (node) => !(node instanceof Element && node.matches(without)),
    timeout: FILE_PATIENCE,
    fetchFn: async (url) => (url.startsWith('blob:') && copy(document, url)) || false,
    onCloneEachNode: showChoice,
  });
  for (const quality of [0.85, 0.7, 0.5, 0.3]) {
    const picture = canvas.toDataURL('image/jpeg', quality);
    if (picture.length * 0.75 <= MAX_BYTES) return picture;
  }
  return null;
}

/** The first of the elements that has a colour gives it to the whole window. */
function background(window: Window, elements: Element[]): string {
  const colors = elements.map((element) => window.getComputedStyle(element).backgroundColor);
  return colors.find((color) => color && color !== 'rgba(0, 0, 0, 0)') ?? '#fff';
}

/** The policy of our apps lets a page show such a picture, but not load it. */
function copy(document: Document, url: string): string | undefined {
  const image = Array.from(document.images).find((one) => one.currentSrc === url && one.complete);
  if (!image?.naturalWidth) return;
  const canvas = document.createElement('canvas');
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  canvas.getContext('2d')?.drawImage(image, 0, 0);
  return canvas.toDataURL();
}

/** A copy of a list has its value as an attribute, which doesn't choose anything. */
function showChoice(node: Node): void {
  if (!(node instanceof Element) || node.localName !== 'select') return;
  for (const option of Array.from(node.querySelectorAll('option')))
    option.toggleAttribute('selected', option.value === node.getAttribute('value'));
}
