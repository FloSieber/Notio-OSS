# Roadmap

This six-month roadmap describes priorities, not delivery guarantees. Security regressions and data-loss bugs take precedence over feature work.

## Month 1 — Establish a trustworthy public baseline

- Complete release review, document license provenance, and publish only after the owner's explicit approval.
- Keep clean installation, unit tests, PostgreSQL integration tests, and production builds reproducible.
- Publish clear security limitations and a private vulnerability-reporting channel.
- Triage early user reports with minimal, synthetic reproductions.

## Month 2 — Accessibility and contributor experience

- Audit keyboard navigation, focus handling, accessible names, contrast, and screen-reader behavior.
- Introduce English localization without losing German functionality.
- Add a guided architecture walkthrough and small, well-scoped contributor issues.
- Add browser acceptance tests for login, editing, sharing, and database views.

## Month 3 — Synchronization and recovery

- Expand disconnect, reconnect, conflicting edit, session expiry, and permission-revocation scenarios.
- Measure collaboration resource limits and test malformed or oversized updates.
- Test backup/restore consistency between PostgreSQL and media storage.
- Publish recovery procedures with realistic failure examples.

## Month 4 — Security and operations

- Review authorization boundaries, request-origin enforcement, upload handling, and session lifecycle.
- Add reviewed proxy examples and deployment checks for WebSockets and security headers.
- Improve safe account recovery and operator provisioning before enabling email flows.
- Evaluate independent security review and document remediation results.

## Month 5 — Reusable components

- Identify stable modules for validation, page permissions, collaboration recovery, and database querying.
- Separate reusable APIs from application-specific behavior, with compatibility tests and examples.
- Publish packages only after license/notice review and a stable maintenance commitment.

## Month 6 — Sustainable maintenance

- Establish release notes, supported-version policy, migration checks, and dependency review cadence.
- Document maintainer responsibilities, contribution review, and incident response.
- Assess demand for desktop/mobile wrappers; native applications are not currently shipped.
- Revisit priorities using real usage and contributor feedback.
