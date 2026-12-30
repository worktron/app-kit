# Review

What a reviewer of an app-kit change holds it to, beside AGENTS.md and each folder's own.

## Changes that land only with a go

A change under these never lands by itself, however its review went: they decide how every app-kit change is checked, released and landed, and a branch that changed one would be judged by its own copy. metamax reads this list from main before it starts a landing by itself.
- the landing: `scripts/land-main.sh`, `scripts/land.ts`, `scripts/land-alone.ts`;
- the gates: `scripts/gates.sh`, `scripts/plugins-to-build.ts`, which says which plugins they build, `scripts/e2e.sh`, `scripts/e2e-clerk.sh`;
- this file, `REVIEW.md`.
