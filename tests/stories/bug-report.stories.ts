import { provideLocationMocks } from '@angular/common/testing';
import { HttpClient } from '@angular/common/http';
import { Component, inject, provideAppInitializer } from '@angular/core';
import { provideRouter } from '@angular/router';
import { recordBrowserLog } from '@jagveerllc/platform/bug-reports';
import { AppShell, Workspaces } from '@jagveerllc/platform/shell';
import { AppRoot } from '@jagveerllc/platform/start';
import { provideTestApp, testWorkspace } from '@jagveerllc/platform/testing';
import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { NEVER } from 'rxjs';
import { expect, fn, userEvent, within } from 'storybook/test';

/** Long enough to scroll, with a colour that the picture must have where the window had it. */
@Component({
  imports: [AppShell],
  template: `<app-shell [nav]="[]"
    ><div pageNotice class="px-4" style="height: 1600px">
      <h1 class="page-title">Papers</h1>
      <div data-testid="mark" style="background: rgb(0, 160, 80); height: 1000px"></div></div
  ></app-shell>`,
})
class Papers {}

const post = fn(() => NEVER);

export default { title: 'Workspace/Report a bug' } satisfies Meta;

function story(theme: 'dark' | 'light', scroll: number): StoryObj {
  return {
    render: () => ({ moduleMetadata: { imports: [AppRoot] }, template: '<app-root />' }),
    decorators: [
      applicationConfig({
        providers: [
          provideTestApp({ config: { bugReports: true } }),
          { provide: HttpClient, useValue: { post } },
          provideLocationMocks(),
          provideRouter([{ path: '**', component: Papers }]),
          provideAppInitializer(() => {
            document.documentElement.dataset['theme'] = theme;
            recordBrowserLog(window);
            inject(Workspaces).setWorkspaces([testWorkspace({ name: 'Ada', slug: 'ada' })]);
          }),
        ],
      }),
    ],
    async play({ canvasElement }) {
      post.mockClear();
      const canvas = within(canvasElement);
      await canvas.findByTestId('mark');
      console.warn('Slow answer from /api/papers?q=secret');
      window.scrollTo(0, scroll);
      await userEvent.click(await canvas.findByTestId('user-menu'));
      await userEvent.click(canvas.getByRole('menuitem', { name: 'Report a bug' }));
      await expect(canvas.getByRole('dialog')).toHaveAccessibleName('Report a bug');
      await expect(canvas.getByRole('textbox')).toHaveFocus();

      // The page is in the picture where it was in the window, with the bar over it and without the dialog.
      const picture = await canvas.findByRole<HTMLImageElement>(
        'img',
        { name: /page/ },
        { timeout: 9000 }
      );
      await picture.decode();
      const drawn = new OffscreenCanvas(picture.naturalWidth, picture.naturalHeight).getContext(
        '2d'
      )!;
      drawn.drawImage(picture, 0, 0);
      const scale = picture.naturalWidth / innerWidth;
      const color = (y: number) =>
        Array.from(drawn.getImageData((innerWidth * scale) / 2, y * scale, 1, 1).data.slice(0, 3));
      const top = canvas.getByTestId('mark').getBoundingClientRect().top;
      const green = ([r, g, b]: number[]) => g > 120 && r < 60 && b < 120;
      await expect(green(color(Math.max(top, 70) + 20))).toBe(true);
      await expect(green(color(20))).toBe(false);

      await userEvent.click(canvas.getByText('Show the logs'));
      const log = canvas.getByRole('region', { name: 'Browser logs' });
      await expect(log).toHaveTextContent('warn    Slow answer from /api/papers', {
        normalizeWhitespace: false,
      });
      await expect(log).not.toHaveTextContent('secret');

      await userEvent.type(canvas.getByRole('textbox'), 'The list is empty.');
      await userEvent.click(canvas.getByRole('button', { name: 'Send report' }));
      await expect(post).toHaveBeenCalledWith(
        '/api/bug-reports',
        expect.objectContaining({
          text: 'The list is empty.',
          screenshot: expect.stringMatching(/^\/9j\//),
          log: expect.stringContaining('Slow answer'),
        }),
        expect.anything()
      );
      canvasElement.dataset['playCompleted'] = 'true';
    },
  };
}

export const Dark = story('dark', 0);
export const LightScrolled = story('light', 400);
