# Audit (2027-01-01)

Scope: verify the live Pages demo works with zero console errors, verify real test
coverage, and check whether this repo consumes brand-kit's icon set via a dependency or
an independently-copied static file (drift risk).

## Live demo — clean, interactive, real content

`https://avioweave.github.io/interiors/` (Pages source `main:/docs`) loaded in headless
Chromium with an error collector injected before first paint
(`Page.addScriptToEvaluateOnNewDocument`, catching `console.error`/`onerror`/
`unhandledrejection` from the very first script, not just after load): **zero errors**,
on initial load, after switching fixtures, and after switching the camera radio to
"Inside, walking through the front door" (confirmed with real screenshots — a top-down
church floor plan with visible pew rows, and a first-person view looking down an
interior aisle through a real doorway gap).

## Real test coverage — confirmed, not just claimed

`npm test` → `node --test test/*.test.mjs`: **47/47 passing** (45 pre-existing + 2 added
by this audit, see "Bug fixed" below) — determinism, opening-consistency, 26
architectural layout-rule assertions (entry=living room, bedrooms reachable only via the
hallway, vestibule buffers the nave, pews face the pulpit, accessory rooms sit behind
the pulpit and connect only to the nave) across 5 fixtures. README claimed 45 tests;
confirmed by actually running them, not by trusting the README.

## Bug fixed: live demo's own status text was stale, understating what's real

`docs/index.html`'s "Status:" paragraph still read (pre-fix): *"a real BSP room
subdivision runs client-side... nothing here is a static mockup... balcony/pulpit boxes
are labelled placeholders"* — this is the OLD, pre-`src/layout.js` description. The
repo's own README is explicit that this is now stale: pulpit and pew rows are **real
generated geometry**, not stub boxes (only the twin-balcony *upper-level* boxes remain
placeholders for `avioweave/religious-institutions`), and the generator is a real
rule-based layout program (`planResidential`/`planChurch` in `src/layout.js`), with
unlabelled BSP only as the fallback for building kinds with no written program. The
live demo's stats line already correctly showed `algorithm rule-based-church`, but the
static prose next to it told a visitor the opposite. Nobody had a test reading the
demo's own text, so this went unnoticed through several commits.

**Fix:** rewrote the status paragraph in `docs/index.html` to describe the real current
system (named `src/layout.js`, named which stub is genuinely still a stub, named the BSP
fallback correctly). **Test added:** `test/demo-status-text.test.mjs` (2 new tests)
reads the shipped `docs/index.html` and asserts it references `layout.js`, does not
regress to the stale "a real BSP room subdivision runs client-side" wording, and does
not claim pulpit/pews are still placeholders. Verified live after push (see below).

## Icon-set consumption — NOT a dependency; confirmed this is by design, not drift

`brand-kit` is `private: true` with no npm publish, so there's no `@avioweave/brand-kit`
package this repo (or anything) could `npm install`. This repo has its own
`icon.svg`/`favicon.ico`, deliberately different artwork from brand-kit's own icon
(confirmed by diff: different path data, different `<title>` — `AvioWeave / interiors`
vs. `AvioWeave / brand-kit`) and from sibling repos' icons too (checked against
`avioweave/buildings`, also different). Cross-checked this is the real, consistent
convention across the family, not something this repo alone does — every sibling repo
has a unique per-repo icon, not a shared copy. **No drift risk here**: these files were
never meant to be the same file, so there is nothing for a brand-kit icon change to
desync.

**One real gap, shared with `draft` and flagged in both repos' AUDIT.md (and in
brand-kit's own):** brand-kit's README states the convention "READMEs start with the
icon linked to the same page" (a top-of-file link to the shared
`avioweave-icon-rounded.svg` via `https://avioweave.github.io/brand/...`). This repo's
README does **not** have that link (checked: only brand-kit's own README has it).
Needs Lewis's call — retrofit it here (and across the rest of the family) to match
brand-kit's stated convention, or treat brand-kit's wording as aspirational/stale and
soften it. Not fixed unilaterally here since it's a cross-repo convention question
outside a single-repo audit's scope.

## Verified live after the fix

- `git push` landed the `docs/index.html` fix + test on `main`.
- Re-fetched `https://avioweave.github.io/interiors/` after the Pages rebuild completed
  and confirmed the new status text is live, and the page still has zero console errors.
