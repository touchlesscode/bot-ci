# Architecture rules (template)
<!-- owner: repo-review-rules -->

Copy to the repo root as `SECOND_LOOK.md` and replace with the repo's real rules. Add a `SECOND_LOOK.md` in an app or folder for rules specific to that subtree. Keep it short; Second Look's main reviewer reads all of it on every run, alongside the repo's docs. The org's testing rules (`testingRules.md`, the Definition of Done) are added after these on every repo, so don't copy them here.

- Data access goes through the data layer (core-db / GraphQL); no raw SQL in app code.
- Auth and secrets never appear in client bundles, logs or test fixtures.
- New packages follow the foundation SDK patterns; no parallel implementations of existing foundation utilities.
- Feature flags gate user-visible behaviour changes (GrowthBook).
- Migrations are additive and reversible; destructive ones need a separate PR.
- Public API or schema changes update their docs and types in the same PR.
