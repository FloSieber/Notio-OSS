# Security Policy

Notio OSS is early-stage software. The current development branch receives fixes; no long-term support release is designated yet. Review [the assessment](docs/SECURITY_REPORT.md) and [deployment requirements](docs/DEPLOYMENT.md) before using real data.

## Reporting a vulnerability

Use the repository's **Security → Advisories → Report a vulnerability** option when available. If private reporting is unavailable, contact a maintainer using a private contact route listed on their GitHub profile. A maintainer can enable a suitable private channel before requesting sensitive details. Do not disclose exploit details, credentials, production URLs, personal data, or data samples in public issues.

Provide affected versions, a synthetic reproduction, expected/observed behavior, and likely impact. Send only the minimum information necessary. The project is maintained by a small team and does not promise a response SLA or a paid bounty. Coordinate public disclosure after a fix and maintainer review.

## Operating safely

- Use a dedicated database, fresh credentials, and storage outside the checkout.
- Terminate TLS at a trusted proxy, restrict app/database ports, and overwrite forwarded headers.
- Keep public signup disabled unless a reviewed account lifecycle exists.
- Run collaboration on loopback behind an authenticated same-origin WebSocket route.
- Keep PostgreSQL, Node.js, dependencies, and container images patched.
- Protect and test backups; encrypt storage and backups according to your needs.
- Treat uploaded files as untrusted. Type checks are not a malware scanner.
- Keep private audit reports and report encryption keys outside version control.

Automated scanning and tests reduce risk but do not establish that the software is free of vulnerabilities.
