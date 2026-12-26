import { applicationConfig, type Meta, type StoryObj } from '@storybook/angular-vite';
import { parseCustomization } from '@jagveerllc/platform/config';
import { type Catalogs, startLanguage } from '@jagveerllc/platform/i18n';
import { InstanceFooter } from '@jagveerllc/platform/shell';
import { StubAuthProvider, provideTestApp } from '@jagveerllc/platform/testing';

const customization = parseCustomization({
  version: 1,
  instance: { id: 'story', productId: 'ayrport' },
  links: { terms: 'https://example.com/terms' },
});
const empty = async () => ({ default: { translations: {} } });
const catalogs: Catalogs = { de: empty, es: empty, fr: empty };

/** The end of a visitor's page in an app with four languages. */
export default {
  title: 'Languages',
  component: InstanceFooter,
  decorators: [
    applicationConfig({
      providers: [provideTestApp({ auth: new StubAuthProvider(), config: { customization } })],
    }),
  ],
  render: () => ({
    template: '<footer class="app-footer"><app-instance-footer /></footer>',
    moduleMetadata: { imports: [InstanceFooter] },
  }),
  async beforeEach() {
    await startLanguage(customization, catalogs);
    return () => startLanguage(customization, {});
  },
} satisfies Meta<InstanceFooter>;

export const Picker: StoryObj<InstanceFooter> = {};
