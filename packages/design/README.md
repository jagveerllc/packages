# @jagveerllc/design

Choose the stylesheet for your host. Each import includes the semantic defaults.

- `@jagveerllc/design/tokens.css` sets only the prefixed custom properties in `tokens.json`.
- `@jagveerllc/design/controls.css` supplies framework-independent controls. Put `data-jv-focus` on a container for keyboard and link treatments, `data-jv-motion` for reduced motion and `data-jv-controls` for `.nav-link` and `.btn` with `.btn-primary`, `.btn-secondary` or `.btn-ghost`. Set `--jv-accent`, `--jv-accent-hover`, `--jv-on-accent` and `--jv-focus-color` from the local theme. Hosts implement disabling controls and handling user actions.
- `@jagveerllc/design/tailwind.css` opts into the Tailwind 4 application styles, including global application defaults. Import after `tailwindcss`. Set the app accent variables on the root element. Applications with runtime themes also import `@jagveerllc/design/instance.css` after the bridge, before their local overrides. Include sources for any packaged components used by Tailwind.

There is no runtime JavaScript. See LICENSE and NOTICE for distribution terms. Offer the matching source and build instructions for each deployment according to its reviewed obligations.
