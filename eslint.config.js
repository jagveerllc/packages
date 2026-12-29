// The rules of every application, for the browser package and its stories.
const { defineConfig } = require('eslint/config');

module.exports = defineConfig(...require('./shared/services/spa/@app@/eslint.config.js'), {
  // The package comes in every language it has a catalog for: no words without a mark.
  files: ['packages/**/*.html'],
  rules: {
    '@angular-eslint/template/i18n': [
      'error',
      {
        checkId: false,
        ignoreAttributes: [
          'aria-autocomplete',
          'aria-controls',
          'aria-describedby',
          'aria-haspopup',
          'aria-labelledby',
          'aria-live',
          'ariaCurrentWhenActive',
          'autocomplete',
          'clip-rule',
          'controls',
          'd',
          'data-testid',
          'fill-rule',
          'inputmode',
          'loading',
          'panelClass',
          'referrerpolicy',
          'rel',
          'rx',
          'scope',
          'stroke-linecap',
          'stroke-linejoin',
          'testId',
          'text-anchor',
          'x',
          'y',
        ],
      },
    ],
  },
});
