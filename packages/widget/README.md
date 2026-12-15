# @orch/widget

The embeddable chat widget (spec §13). One self-contained IIFE bundle served
from a CDN; it reads `data-*` attributes, fetches `/v1/widget/config`, and
injects its UI into a **Shadow DOM** so host-page styles cannot reach in and its
own styles cannot leak out.

## Embed

```html
<script
  src="https://cdn.example.com/widget/v1/orc-chat.js"
  async
  data-orc-key="YOUR_WIDGET_KEY"
  data-orc-base="https://chat.example.com"
></script>
```

Optional attributes: `data-orc-mode` (`floating` | `inline`), `data-orc-target`
(selector for inline), `data-orc-locale`, `data-orc-open="true"`,
`data-orc-auto="false"` (mount manually via `window.OrcChat.init({...})`).

## Global API

`window.OrcChat` — `init(opts)`, `open()`, `close()`, `toggle()`,
`send(text)`, `setContext({pageUrl, locale})`, `on(event, cb)` (`open` /
`close` / `message`), `forget()`, `destroy()`.

## Security & accessibility

- **No `innerHTML`.** Assistant Markdown is rendered to DOM nodes only
  (`src/markdown.ts`), so `<img onerror=…>` or `<script>` in model output is
  inert text. Links are http/https only, `rel="noopener nofollow"`, with an
  optional host allowlist. Covered by `test/markdown.test.ts`.
- **Shadow DOM isolation** with `:host { all: initial }`; admin custom CSS is
  scoped to the shadow root and stripped of `</style>`, `@import`, `expression(`.
- No cookies, no fingerprinting; only an opaque session token in
  `sessionStorage`.
- Keyboard accessible: `role="log"` + `aria-live="polite"` transcript, focus
  trap in the panel, Esc to close, visible focus rings, reduced-motion aware,
  mobile full-screen.

Bundle size: ~6 KB gzipped (target < 40 KB).

## Framework wrappers

Thin wrappers load this bundle once and destroy the instance on unmount:
`@orc/chat-react`, `@orc/chat-vue`, `@orc/chat-angular` (in `packages/sdk-*`),
plus a WordPress companion plugin (`packages/wp-plugin`). Each ships with its
own toolchain and is not part of this repo's lint/typecheck.

## Testing status

The XSS-safe renderer and link/CSS rules are unit-tested here (happy-dom). The
full browser acceptance pass — axe-core (no serious violations), keyboard
walkthrough, and manual smoke on HTML/React/Angular/WordPress/Shopify — runs via
Playwright in CI and against `example/index.html`; it is not run in this
headless package test.
