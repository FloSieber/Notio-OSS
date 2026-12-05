# Contributing to Notio OSS

Thank you for helping improve a self-hosted workspace people can understand and maintain.

## Before starting

Read the [README](README.md), [architecture](docs/ARCHITECTURE.md), [testing guide](docs/TESTING.md), and [code of conduct](CODE_OF_CONDUCT.md). Check existing issues and discuss substantial changes before investing in a large implementation. Never include real customer records, credentials, private URLs, production database exports, or personal screenshots in an issue or pull request. Use fictional fixtures and reserved example domains.

Report vulnerabilities privately as described in [SECURITY.md](SECURITY.md).

## Development workflow

1. Follow the local setup instructions with your own isolated database and secrets.
2. Create a focused branch and keep changes small enough to review.
3. Use TypeScript and existing patterns. For Next.js changes, read the matching documentation under `node_modules/next/dist/docs/`; version-specific behavior matters.
4. Add meaningful regression tests for changed behavior, especially authorization, synchronization, data migrations, and validation.
5. Run `npm run check:publication`, `npm run db:generate`, `npm run typecheck`, `npm run lint`, `npm test`, and `npm run build`. Run the isolated integration suite when server/data behavior changes.
6. Describe the problem, resulting behavior, validation, compatibility implications, and remaining limitations in your pull request.

## Engineering expectations

- Authorize every resource on the server. An authenticated session alone does not grant page access.
- Use transactions and optimistic concurrency for related writes. Preserve rollback and permission-revocation behavior.
- Validate request bodies, resource identifiers, upload sizes/types, and WebSocket messages.
- Do not log passwords, tokens, cookies, database URLs, page bodies, or invitation links.
- Keep tests deterministic and synthetic. Test tools must refuse production infrastructure and must not copy existing databases.
- Avoid introducing hosted-service requirements. Document any optional external integration and make it opt-in.
- Preserve keyboard use, focus visibility, semantic controls, and light/dark theme behavior.
- Change schema through versioned Prisma migrations and test fresh and repeated deployment.
- Pin dependency versions; justify new dependencies and update license notices/inventory with `npm run licenses`.

## Review and maintenance

Maintainers may request smaller scope, additional evidence, or follow-up work. CI success is necessary but does not replace review. Include relevant documentation in the same change; identify breaking changes explicitly. AI-assisted contributions receive the same review and testing requirements, and contributors remain responsible for their contents.

## Licensing contributions

By submitting a contribution, you confirm that you have the right to submit it under the project's MIT license. Existing third-party licenses and notices remain in effect. Do not copy code or assets from another project without compatible rights and attribution. No separate contributor license agreement is currently required.
