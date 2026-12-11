# Contributing

Quietletter Core is open source under the [GNU AGPL-3.0](LICENSE).

## Before you start

- Security issues never go into a public issue. Follow [SECURITY.md](SECURITY.md) instead.
- Bugs and questions: open a GitHub issue.
- A pull request is merged only after you sign the [Contributor License Agreement](CLA.md). The
    CLA Assistant bot asks you to sign it on your first pull request. I also run the hosted
    Quietletter service, whose server is closed source, and the CLA lets an accepted change go into
    it as well.

## What a good pull request looks like

- One focused change, explained in the description.
- The safety rules stay as they are: a grace period of at least 48 hours, warnings by push and
    email before anything fires, and a missed check-in as the only trigger. A change that loosens
    them won't be merged.
- The API is shared with the Quietletter app and the hosted service. A change to a route, a
    request or response shape, an error code or the export file needs a reason the app can follow,
    and a change to the export format bumps its `schemaVersion`.
- The release page decrypts with libsodium, the same envelope the app writes. A change that brings
    in home-made cryptography (a custom primitive or scheme) won't be merged.
- Schema changes go through `npm run db:generate`, which writes a new migration to `drizzle/`.
    Applied migrations are never edited.
- Tests travel with the code: new behaviour comes with tests, changed behaviour updates them. The
    coverage gate is 80% for every file and 90% for `src/shared`, `auth.ts`, `service.ts` and
    `logic.ts`.
- `npm run build` passes locally: formatting, lint, the text and style check, types, tests with
    coverage and the compile to `dist/`. `npm run fix` applies the Prettier and ESLint fixes.
- Commit messages follow [Conventional Commits](https://www.conventionalcommits.org/)
    (`type(scope): subject`), and a hook checks them.
