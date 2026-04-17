# E2E Tests

End-to-end tests for the Defer extension, using Playwright against the built
WXT output at `.output/chrome-mv3`.

## Canonical references

- WXT E2E guide: https://wxt.dev/guide/essentials/e2e-testing
- WXT official example: https://github.com/wxt-dev/examples/tree/main/examples/playwright-e2e-testing
- Playwright Chrome extensions: https://playwright.dev/docs/chrome-extensions

## Local runbook

```bash
pnpm install
pnpm exec playwright install chromium   # one-time
pnpm build                              # REQUIRED: produces .output/chrome-mv3
pnpm e2e                                # headless smoke suite
pnpm e2e:headed                         # debug: watch the browser
pnpm e2e:ui                             # Playwright UI mode
```

Open the last report:

```bash
pnpm exec playwright show-report
```

## Architecture

- `fixtures.ts` launches a **persistent** Chromium context with
  `--load-extension=.output/chrome-mv3` and derives the extension ID from the
  MV3 service worker URL. Each test gets its own isolated user-data-dir so
  `chrome.storage.local` state never leaks between tests.
- `pages/popup.ts`, `pages/options.ts` expose stable selectors via
  `data-testid` attributes defined in the popup and options React apps.
- `smoke.spec.ts` contains the 5 critical-journey smoke tests (see the plan
  document for the list).

## Selector policy

1. Prefer `getByRole({ name })` for semantic elements.
2. Use `data-testid` only for controls whose accessible name is unstable
   (icons, toggles, list rows).
3. Never assert on Tailwind class names or text copy that is likely to churn.
4. Never use `waitForTimeout`. Use `expect(locator).toBeVisible()`,
   `toHaveCount(...)`, or Playwright auto-waiting instead.

## CI

The `.github/workflows/e2e.yml` workflow runs on PRs and pushes to `main`:

1. `pnpm install --frozen-lockfile`
2. `pnpm build`
3. `pnpm exec playwright install --with-deps chromium`
4. `xvfb-run pnpm e2e` (extensions require a display server)
5. Uploads `playwright-report/` and `test-results/` as artifacts.

CI uses `retries: 2` and `workers: 1`. Locally, retries are `0` for fast
feedback.

## Troubleshooting

- **"Extension build not found at .output/chrome-mv3"** — run `pnpm build`
  first.
- **Service worker never appears** — the manifest may have failed to load.
  Check `chrome://extensions` in a headed run (`pnpm e2e:headed`).
- **A test hangs on `waitForEvent('page')`** — the target button is not
  opening a new tab; inspect the page object selector.
- **Selector drift after UI copy changes** — prefer updating the page object
  rather than the test body, and keep `data-testid` attributes on
  non-semantic controls.

## Ownership

- Owner: extension team.
- PR policy: UI changes that touch popup/options must update selectors and
  tests in the same PR.
- New user-facing features must add at least one E2E test.
