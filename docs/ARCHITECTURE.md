# Architecture

Notio OSS is a TypeScript web application built with Next.js App Router, React, PostgreSQL, Prisma, Better Auth, BlockNote, Yjs, and Hocuspocus. The application and collaboration service use the same installation's database and session model. No hosted backend is required.

## Main boundaries

| Area | Location | Responsibility |
| --- | --- | --- |
| HTTP interface | `src/app/api` | Request parsing, same-origin checks, access checks, response shaping |
| Session and workspace access | `src/server` | Authentication, membership, owner consistency, page grants, storage |
| Application logic | `src/features` | Pages, structured databases, comments, search, collaboration, audit |
| User interface | `src/components` | Editing, navigation, account/workspace controls, dialogs |
| Collaboration | `services/collaboration` | Loopback WebSocket server, authorization revalidation, Yjs persistence |
| Data model | `prisma/schema.prisma` | Workspaces, accounts/sessions, memberships, pages, databases, media, history, comments |
| Migrations | `prisma/migrations` | Ordered schema changes; no production data snapshot |

## Request and data flow

The Next.js proxy checks workspace access for protected routes. Route handlers and repositories enforce resource-level permissions as well; do not rely on the proxy as the only boundary. Sessions are persisted in PostgreSQL. Active workspace selection is checked against current membership on every request.

Owners and administrators have broad workspace access; editors and viewers require explicit page grants. Ordinary child pages do not automatically inherit grants. Database records follow their container's access policy. Relation targets, media, history, comments, and search results require corresponding visibility.

Page/database mutations use server-side validation, transactions, and revision checks. Search uses PostgreSQL full-text indexes rather than an external search service. Media uses generated storage keys and filesystem storage outside the checkout. The stored original filename is metadata, not a filesystem path.

Collaboration authenticates the session and origin, checks document/workspace identity, applies read/write permissions, and revalidates access. Yjs updates and snapshots are persisted in PostgreSQL. The browser can retain draft/recovery state; shared or lost client devices require an operational data-protection policy.

## Deployment shape

Development runs the web process and loopback collaboration process separately, with a dedicated PostgreSQL instance/volume. Public hosting requires a trusted TLS proxy for HTTP and WebSocket traffic. See [deployment](DEPLOYMENT.md). Horizontal scaling and distributed collaboration coordination are not provided as a validated feature.
