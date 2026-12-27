import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Markdown } from '@jagveerllc/platform/markdown';

@Component({
  imports: [Markdown],
  template: `<app-markdown [text]="text()" [allowedLinks]="allowed()" [headingLevel]="3" />`,
})
class Host {
  readonly text = signal('');
  readonly allowed = signal<string[] | null>(null);
}

async function show(text: string, allowed: string[] | null = null) {
  const fixture = TestBed.createComponent(Host);
  fixture.componentInstance.text.set(text);
  fixture.componentInstance.allowed.set(allowed);
  await fixture.whenStable();
  const root = (fixture.nativeElement as HTMLElement).querySelector('app-markdown')!;
  const all = (selector: string) => [...root.querySelectorAll<HTMLElement>(selector)];
  return {
    fixture,
    root,
    all,
    texts: (selector: string) => all(selector).map((x) => x.textContent.trim()),
    text: () => root.textContent.replace(/\s+/g, ' ').trim(),
    links: () => all('a').map((a) => [a.textContent, a.getAttribute('href')]),
  };
}

describe('Markdown', () => {
  it('draws what people write in it', async () => {
    const page = await show(
      [
        '# A flock',
        '',
        'Birds **steer** by *three* rules, ~~four~~, see `step()`. A&nbsp;&copy; &lt;b&gt; \\*',
        'and a new line.  ',
        'And another.',
        '',
        '3. first',
        '4. second',
        '   - inner',
        '',
        '> quoted',
        '',
        '---',
        '```python',
        'x = 1 &lt; <b>2</b>',
        '```',
      ].join('\n')
    );
    const heading = page.all('[role=heading]')[0];
    expect([heading.textContent.trim(), heading.getAttribute('aria-level')]).toEqual([
      'A flock',
      '3',
    ]);
    expect(page.texts('strong, em, del, p code')).toEqual(['steer', 'three', 'four', 'step()']);
    expect(page.texts('p')[0]).toContain('A\u00a0© <b> *');
    expect(page.all('p br')).toHaveLength(1);
    expect(page.all('ol')[0].getAttribute('start')).toBe('3');
    expect(page.texts('ol ul li')).toEqual(['inner']);
    expect(page.texts('blockquote')).toEqual(['quoted']);
    expect(page.all('hr')).toHaveLength(1);
    expect(page.texts('pre')).toEqual(['x = 1 &lt; <b>2</b>']);
  });

  it('adds no space of its own between words', async () => {
    const page = await show('Un**believ**able, [link](https://example.com)s and `code`.');
    expect(page.root.querySelector('p')!.textContent).toBe('Unbelievable, links and code.');
  });

  it('has tables and tick boxes', async () => {
    const page = await show('| a | b |\n|--:|---|\n| 1<br>2 | *3* |\n\n- [x] draw\n- [ ] share');
    expect(page.texts('th')).toEqual(['a', 'b']);
    expect(page.texts('td')).toEqual(['12', '3']);
    expect(page.all('td')[0].style.textAlign).toBe('right');
    expect(page.all('td br')).toHaveLength(1);
    expect(page.texts('li').map((x) => x.replace(/\s+/g, ' '))).toEqual([
      'Done: ☑draw',
      'To do: ☐share',
    ]);
    // Wide content scrolls on its own, so the keyboard has to reach it.
    expect(page.all('[tabindex="0"]').map((x) => x.getAttribute('aria-label'))).toEqual(['Table']);
  });

  it('shows HTML as text, and leaves comments out', async () => {
    const page = await show(
      '<!-- note -->\n\n<div class="dialog-backdrop" onclick="x()">Sign in</div>\n\n' +
        'a <img src=x onerror=alert(1)> <script>alert(1)</script> b'
    );
    expect(page.all('div, img, script')).toEqual([]);
    expect(page.text()).toBe(
      '<div class="dialog-backdrop" onclick="x()">Sign in</div>' +
        'a <img src=x onerror=alert(1)> <script>alert(1)</script> b'
    );
  });

  it('links only to web, mail and own addresses, in a new tab that knows nothing of this one', async () => {
    const page = await show(
      '[a](https://example.com/x?y=1) [b](/w/ada) <mailto:ada@example.com> www.example.org ' +
        '[c](javascript:alert(1)) [d](data:text/html,x) [e](//evil.example) [f](#top) [g](other.md)'
    );
    expect(page.links()).toEqual([
      ['a', 'https://example.com/x?y=1'],
      ['b', '/w/ada'],
      ['mailto:ada@example.com', 'mailto:ada@example.com'],
      ['www.example.org', 'http://www.example.org/'],
    ]);
    expect(page.text()).toMatch(
      /c \(javascript:alert\(1\)\) d \(data:text\/html,x\) e \(\/\/evil.example\) f \(#top\) g \(other.md\)$/
    );
    for (const link of page.all('a')) {
      expect(link.getAttribute('rel')).toBe('nofollow ugc noopener noreferrer');
      expect(link.getAttribute('target')).toBe('_blank');
    }
  });

  it('reads an address as the browser does before it decides', async () => {
    const page = await show(
      '[a](https://example.com/?x=1&amp;y=2) [b](java&#115;cript:alert(1)) [c](</\t/evil.example>) ' +
        '[d](/..//evil.example) [e](/.//evil.example) [f](/a/../b)'
    );
    expect(page.links()).toEqual([
      ['a', 'https://example.com/?x=1&y=2'],
      ['f', '/b'],
    ]);
  });

  it('leaves an address as text unless it is one of the allowed ones', async () => {
    const page = await show(
      '[read](https://example.com) and [leak](https://evil.example/?q=secret), https://evil.example/2',
      ['https://example.com/']
    );
    expect(page.links()).toEqual([['read', 'https://example.com/']]);
    expect(page.text()).toBe(
      'read and leak (https://evil.example/?q=secret), https://evil.example/2'
    );
  });

  it('loads no image: it links to it', async () => {
    const page = await show(
      '![A chart](https://tracker.example/p.gif) ![](data:image/png;base64,AA) ' +
        '[![badge](https://ci.example/b.svg)](https://ci.example)'
    );
    expect(page.all('img')).toEqual([]);
    expect(page.links()).toEqual([
      ['Image: A chart', 'https://tracker.example/p.gif'],
      ['Image: badge', 'https://ci.example/'],
    ]);
    expect(page.text()).toContain('Image (data:image/png;base64,AA)');
  });

  it('draws text made to break it in a moment', async () => {
    for (const piece of [
      '> ',
      '- ',
      '1. ',
      '*a ',
      '**a *b ',
      '[a](',
      '![',
      '<a ',
      '| ',
      '`a ``',
      '&#',
    ]) {
      const started = performance.now();
      const page = await show(piece.repeat(20_000));
      expect(page.root.children.length, piece).toBeGreaterThan(0);
      // One of them took five seconds on a busy build machine.
      expect(performance.now() - started, piece).toBeLessThan(15_000);
      page.fixture.destroy();
    }
  }, 60_000);

  it('stops drawing boxes in boxes at a depth nobody writes', async () => {
    const page = await show('> '.repeat(300) + 'deep');
    expect(page.all('blockquote')).toHaveLength(16);
    expect(page.text()).toMatch(/^> .* deep$/);
  });

  it('follows an answer while it is written, without drawing it anew', async () => {
    const page = await show('One **two');
    const paragraph = page.root.querySelector('p');
    page.fixture.componentInstance.text.set('One **two** three');
    await page.fixture.whenStable();
    expect(page.root.querySelector('p')).toBe(paragraph);
    expect(page.texts('strong')).toEqual(['two']);
    page.fixture.componentInstance.text.set('');
    await page.fixture.whenStable();
    expect(page.root.children).toHaveLength(0);
  });
});
