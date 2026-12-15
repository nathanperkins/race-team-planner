# Agent Instructions

## Issue Tracking & Pull Requests

This project tracks work with **GitHub Issues** and **Pull Requests** using the `gh` CLI.

### Essential Commands

```bash
gh issue list                               # List open issues
gh issue list --milestone "<version>"       # List open issues in a milestone
gh issue view <num>                         # Full issue details and comments
gh issue create --title="..." --body="..." --assignee nathanperkins --milestone "<version>"
gh pr create --title="..." --body="..." --assignee nathanperkins --milestone "<version>"
gh stack init <branch1> <branch2> ...       # Group branches into a GitHub PR stack (bottom to top)
gh stack submit --open                      # Push stack branches and link PRs on GitHub
gh stack rebase && gh stack push            # Cascade-rebase stack onto main and push
```

- Work on dedicated branches off `main` (`feat/...`, `fix/...`, `chore/...`, `docs/...`).
- **Stacked PRs**: When opening dependent PRs or a multi-PR batch, use GitHub's native **Stacked PRs** feature via the `github/gh-stack` CLI extension (`gh extension install github/gh-stack` if not installed). Order the stack with the **simplest, lowest-risk PRs at the bottom** (closest to `main`) so they can be reviewed and merged first, and use `gh stack rebase` / `gh stack sync` to keep upper layers cleanly rebased as lower PRs merge.
- Assign issues and PRs to `nathanperkins` and attach the active milestone.
- Link commits and PRs to issues with `Closes #<num>` so issues close automatically on merge.
- **Proactive Versioning & Changelog**: Manage version numbers and `CHANGELOG.md` continuously as work lands so the branch is always release-ready without a separate finalize-changelog PR:
  - On the first PR targeting a new milestone version, bump `package.json` and `package-lock.json` to that milestone version and add its section to `CHANGELOG.md` **already finalized as if releasing the same day** (current day's release date, issue count + milestone link, and `### Highlights`).
  - On every feature/fix PR in the milestone, add a concise bullet to `CHANGELOG.md` and keep the release date, issue count, and `### Highlights` up to date (keep security-related entries high-level without disclosing vulnerability details, and omit fixes to unreleased features).
  - **Keep entries short and user-facing**: each bullet is a bold title + 1–2 short sentences + issue link + `by [Nathan]` — no file paths, function names, migration IDs, env/Terraform details, or test counts (those belong in the PR). `### Highlights` is one intro line plus at most ~5 brief bullets, never a long paragraph.
  - At release time, simply cut the release branch/tag directly if the date and count are already current.
- Release conventions: release branches are named `v1.x`, tags are annotated `v1.x.y`, and releases are published via `gh release create`.

## Development Workflow

1. **Focus**: Work on **one epic or feature at a time**.
2. **Start**: Check open GitHub Issues (`gh issue list`) and branch from an up-to-date `main`.
3. **Tests (TDD) & Changelog**: Design architecture with testing in mind; add tests before implementing where possible (otherwise immediately after). Update `CHANGELOG.md` (and bump `package.json` / `package-lock.json` on the first PR of a new milestone) as part of the PR.
4. **Code Review**: Run a comprehensive code review before committing (`/prepare-commit` or specialized review subagents for quality, security, performance, and tests). Fix any critical issues before proceeding.
5. **Quality Checks**: `.husky/pre-commit` (via `scripts/git-hooks.mjs`) runs fast staged-aware checks on every `git commit`: `prettier --check` on staged files, `terraform fmt -check` on staged `.tf` files, `eslint --max-warnings=0` on staged JS/TS files, incremental `tsc --noEmit`, and `vitest related --run` on affected tests (escalating to full repo checks if global config/schema files are staged, or skipping lint/typecheck/tests on docs-only `*.md` commits). `.husky/pre-push` automatically runs fast full-repo `prettier --check .`, `terraform fmt -check`, `npm run lint`, and `npm run typecheck` once before pushing (skipping tags, deletions, and `pr-screenshots`; docs-only pushes check Prettier only), while GitHub Actions CI runs full `next build` and full `npm test -- --run` in parallel on PRs. Simply run `npm run format` before `git add` & `git commit` rather than running hooks redundantly beforehand (use `npm run format && git hook run pre-commit` only when verifying without committing).
   When touching `prisma/schema.prisma`, `lib/prisma.ts`, or auth adapter code, also run real-PostgreSQL integration tests:
   ```bash
   npm run db:test && npm run test:integration
   ```
6. **UI Screenshots**: For any PR that affects the UI, capture browser screenshots of the updated UI states (e.g. via headless Playwright against the dev server) — including **before and after** screenshots whenever changing an existing UI element, and screenshots demonstrating the feature in action when adding a new UI feature — and embed them directly in the PR description (hosted on the orphan `pr-screenshots` branch so binary images never enter `main`).
7. **Follow-ups & Docs**: File GitHub Issues (`gh issue create`) for any remaining follow-up work, clean up stashes/stale branches, and update `AGENTS.md` with any lessons that would make future sessions more efficient.

### Living Feature Specs & Playwright BDD

- **Living Domain Specs + Executable Gherkin**: Maintain lightweight, implementation-free domain specs in `docs/specs/*.md` (product behavior and domain invariants only — no internal filenames, schema details, or implementation notes), paired with executable Gherkin `.feature` files in `e2e/features/*.feature` via `playwright-bdd` for both UI domains (browser fixtures) and backend domains like Discord notifications (pure Node step definitions with zero browser overhead).
- **Spec-First PRs**: For new major features, support spec-first PRs by tagging unimplemented scenarios `@fixme` so CI stays green while the spec and Gherkin scenarios are reviewed before implementation; remove `@fixme` in the implementation PR.
- **Pragmatic Maintenance**: Keep specs focused on major features and invariants worth preserving across refactors, and update the relevant domain spec and `.feature` file whenever changing behavior in that area.
- **Next.js Dev Guard**: Next.js 16.5 `next dev` auto-appends `<!-- BEGIN:nextjs-agent-rules -->` to `AGENTS.md` — always run `git checkout -- AGENTS.md` after running Playwright or the dev server before committing.

### Critical Rules

> [!IMPORTANT]
> Do NOT run `npm run lint`, `npm run build`, or `npm test` individually.
> Run `npm run format` before `git add` & `git commit` (fast staged `.husky/pre-commit`) and let `.husky/pre-push` + GitHub Actions CI run full-repo checks (or use `npm run format && git hook run pre-commit` when checking without committing).

- **NEVER add `Co-Authored-By` trailers** to commits (enforced by `.husky/commit-msg`).

## Project-Specific Architecture

- **Auth & Middleware**: This project uses **`proxy.ts`** at the root instead of `middleware.ts`. It handles base authentication and enforces the onboarding tunnel.
- **Onboarding Enforcement**: Redirection logic is centralized in **`proxy.ts`**. To prevent the "Stale Edge Cookie" issue after saving profile/onboarding data, client-side forms call `update({...})` to trigger `POST /api/auth/session` (`trigger === 'update'`), which authoritatively reloads `role`, `iracingCustomerId`, and `expectationsVersion` from PostgreSQL in `lib/auth.ts` and writes a fresh JWT cookie without trusting client-supplied payload fields.
- **Prisma 7 Imports & Generation**: Prisma generates to `lib/generated/prisma` (gitignored) instead of `@prisma/client`. Never import from `@prisma/client` in app, test, script, or `types/` files. Import enums (`UserRole`, `SyncSource`, `SyncStatus`, `TeamAssignmentStrategy`) from `@/lib/generated/prisma/enums` (Edge/client-safe), use `import type { Prisma } from '@/lib/generated/prisma/client'` in `'use client'` components, and run `npx prisma generate` manually after `prisma/schema.prisma` changes (`migrate dev` no longer auto-generates in Prisma 7).
- **Database Driver & Integration Tests**: `lib/prisma.ts` uses `@prisma/adapter-pg` (`pg`) with `buildPrismaPgConfig()` (enforcing TLS for non-local hosts like Supabase since `pg` defaults to `ssl: false`), while `prisma.config.ts` uses `DIRECT_URL || DATABASE_URL` for migrations. Run `npm run db:test && npm run test:integration` when changing schema, Prisma, or auth adapter code.
- **Auth & OAuth Tokens**: Discord OAuth tokens and metadata are never stored (`lib/auth.config.ts` `account() { return {} }` + `lib/auth-adapter.ts` `stripOAuthTokens`; `access_token`, `refresh_token`, `id_token`, `expires_at`, `token_type`, `scope`, and `session_state` columns are dropped from `Account`).
- **iRacing Team IDs**: Real iRacing team IDs from `/data/team/get` are **negative integers** (e.g. `-330963`), so never filter real teams by `iracingTeamId > 0` — unlinked manual placeholder teams have `iracingTeamId < 0` and zero `teamMembers`.
- **Cloud Run & OpenTelemetry**: Cloud Run runs with `cpu_idle = true` (request-based billing) and `max_instance_count = 1`. Because idle CPU is throttled between requests, `instrumentation.node.ts` exports traces to GCP's native OTLP gRPC endpoint (`telemetry.googleapis.com:443`, `roles/telemetry.tracesWriter`, per-RPC ADC metadata credentials, `gcp.project_id` from `GOOGLE_CLOUD_PROJECT`), omits `PeriodicExportingMetricReader` on Cloud Run (`K_SERVICE`), and uses OTel v3 `BatchSpanProcessor` (`exportTimeoutMillis: 8_000`) so high-volume syncs (500+ Prisma spans) stay within Cloud Trace's free per-minute write-request quota. Keep `@grpc/grpc-js`, `@opentelemetry/exporter-trace-otlp-grpc`, and `@opentelemetry/otlp-grpc-exporter-base` in `next.config.ts` `serverExternalPackages` so Next.js standalone tracing includes the full `@grpc/grpc-js` package alongside OTel's dynamic `require()`.
- **Deploy, Staging Toggle & Logging**: `./scripts/deploy.sh <env>` extracts `project_id`, `region`, and `app_name` (`iracing-team-planner`) from `terraform/<env>.tfvars` and deploys immutable git SHA tags. `./scripts/toggle-env.sh staging pause|resume|status` toggles Cloud Run ingress and Cloud Scheduler jobs across both `us-west1` and `us-central1` without touching DNS, TLS, Discord, or Supabase. Production Pino logs use `messageKey: 'message'` (filter Cloud Logging by `jsonPayload.message`, not `.msg`), and ESLint enforces `no-console` (use `createLogger()`).

@./README.md
