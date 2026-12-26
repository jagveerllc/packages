import { defineMain } from '@storybook/angular-vite/node';
import tailwindcss from '@tailwindcss/vite';

export default defineMain({
  framework: { name: '@storybook/angular-vite', options: { compodoc: false } },
  stories: ['../tests/stories/**/*.stories.ts'],
  addons: ['@storybook/addon-a11y'],
  core: { disableTelemetry: true },
  viteFinal(config) {
    config.plugins = [...(config.plugins ?? []), tailwindcss()];
    return config;
  },
});
