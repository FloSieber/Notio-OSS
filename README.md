# Notio OSS

A self-hosted collaborative workspace for notes, nested pages, and structured databases. Your PostgreSQL database and local file storage hold your data; no hosted authentication, editor, or synchronization service is required.

**Status:** early-stage software, prepared for an initial independent open-source release. Read the [security assessment](docs/SECURITY_REPORT.md) before deploying. The interface is currently German; English localization is planned. This is a responsive web application, not a native Windows, macOS, iOS, or Android application.

## Features

- Block-based editing, nested pages, favorites, and a recoverable trash.
- Database tables, boards, calendars, galleries, relations, filters, and sorting.
- Multiple workspaces with owner, administrator, editor, and viewer roles.
- Invitation-based accounts, database-backed sessions, and page-specific sharing.
- Yjs/Hocuspocus collaboration, presence, page history, and recovery of local drafts.
- Comments, mentions, notifications, and PostgreSQL full-text search.
- Authorized media uploads stored outside the source tree.
- Light and dark themes, keyboard interactions, and reusable UI components.

Notio OSS is an independent project. It is not affiliated with Notion Labs or Anthropic. No production service, user account, existing database, or previous Git history is included.

## Requirements

- Node.js 24 (`>=24.15.0 <25`); npm **11.19.0**. Check both versions before installing.
- PostgreSQL 18, or Docker Engine with Compose v2 for the development database.
- Git and network access to the npm registry for installation.

The host can be Windows, macOS, or Linux. Development defaults are web port 3039, collaboration port 3139, and database port 55439; session/workspace cookies and browser storage use the independent notio-oss namespace. Docker Desktop is optional; use a container engine permitted by your organization's licensing policy.

## Local setup

```sh
git clone https://github.com/FloSieber/Notio-OSS.git
cd Notio-OSS
npm install --global npm@11.19.0
cp .env.example .env
```

On PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Generate separate database and authentication secrets with `node -e "console.log(require('node:crypto').randomBytes(32).toString('hex'))"`. Replace both placeholders in `.env`, including the password in `DATABASE_URL`. Never reuse another installation's credentials. Use the exact same browser origin as `BETTER_AUTH_URL`.

```sh
npm ci --strict-peer-deps
docker compose -p notio-oss-dev up -d postgres
npm run db:generate
npm run db:deploy
npm run workspace:init
npm run auth:bootstrap -- --workspace-id 00000000-0000-4000-8000-000000000001 --email owner@example.test --name "Local Owner"
npm run dev
```

Choose your own owner email and name; the example identity is fictional. Bootstrap prompts for a new password without echoing it. Workspace initialization refuses a nonempty database; bootstrap refuses to replace an existing owner. Both commands require a loopback database. Open <http://127.0.0.1:3039>. Public signup and password-reset email are disabled.

In a second terminal, start live collaboration:

```sh
npm run collaboration
```

The development WebSocket service binds to `127.0.0.1:3139`. Keep `NEXT_PUBLIC_COLLABORATION_URL` in sync if you change the port. Next.js reads `.env`; the collaboration command uses Node's `--env-file-if-exists` option. Browser-visible environment variables are public and must never contain secrets.

Default development PostgreSQL uses loopback port **55439** and a distinct Compose project/volume. Default media storage is `~/.notio-oss/media`, separate from other applications. You can set an absolute `MEDIA_STORAGE_PATH` outside the repository. No existing data is imported automatically.

## Quality checks

```sh
npm run check:publication
npm run db:generate
npm run typecheck
npm run lint
npm test
npm run build
npm audit
```

Integration tests require a **dedicated disposable PostgreSQL cluster**, not your development or production instance. They create and remove random empty test databases; they never clone existing data. See [testing](docs/TESTING.md). CI runs unit tests, real PostgreSQL integration tests, the access-audit end-to-end suite, dependency auditing, and a production build on every push and pull request. CI also checks Windows and macOS unit/build compatibility.

## Hosting and security

Start with [deployment guidance](docs/DEPLOYMENT.md), [architecture](docs/ARCHITECTURE.md), and the [security policy](SECURITY.md). The production Compose file is a web/database starting point; collaboration is a separate loopback service behind the same trusted TLS proxy. Complete TLS, proxy headers, secrets, backups, restore drills, and WebSocket routing before hosting real data. Uploads are type-checked but are not malware-scanned. Database and file encryption at rest are operator responsibilities.

## Contributing and plans

Read [CONTRIBUTING.md](CONTRIBUTING.md), the [six-month roadmap](ROADMAP.md), and [CODE_OF_CONDUCT.md](CODE_OF_CONDUCT.md). Small, well-tested improvements to accessibility, authorization, synchronization, documentation, and contributor experience are welcome.

## License

Original application code and the new text/SVG branding are available under the [MIT License](LICENSE). Dependencies retain their own licenses, including BlockNote's MPL-2.0 and the font's OFL-1.1. See [third-party obligations](THIRD_PARTY_NOTICES.md) and the [dependency inventory](docs/DEPENDENCIES.json). Preserve required notices when distributing bundles or containers.
