# Deployment

The recommended starting point is a private local installation. Public hosting requires an operator to configure a trusted TLS proxy, account provisioning, persistence, backups, and monitoring. The production Compose file supplies the web/database services only; it is not a complete managed hosting solution.

## Separate installation

Use a new directory, a unique Compose project name such as `notio-oss-prod`, a new PostgreSQL database/user/password, a new authentication secret, and separate media storage. Never reuse an existing application's environment files, storage volume, database, accounts, DNS settings, or CI secrets. Schema migrations are application code; they contain no existing user data.

Development defaults use web port 3039, collaboration port 3139, and database port 55439 and `~/.notio-oss/media`. Check ports and volume names before starting. The application cannot determine whether a deliberately supplied `DATABASE_URL` belongs to another installation: the operator must provision the correct independent target.

## Public web configuration

- Set `BETTER_AUTH_URL` to the exact HTTPS origin, without credentials, path, query, or fragment.
- Generate a unique `BETTER_AUTH_SECRET` of at least 32 bytes. Keep environment files out of source control.
- Set `BETTER_AUTH_TRUSTED_PROXIES` to the actual reverse proxy addresses/CIDRs. Do not copy an example value blindly or trust broad public networks.
- Overwrite forwarded host, protocol, and client-IP headers at the proxy. Reject unexpected hosts and prevent direct access to the application port. Same-origin request checks depend on this boundary.
- Use a container-network `DATABASE_URL` for Compose, with hostname `postgres` and port `5432`; the development loopback URL is not valid inside the web container.
- Set `NEXT_PUBLIC_COLLABORATION_URL` to the intended same-origin `wss://` route **before building**; Next.js embeds public variables in the browser bundle. It must not contain credentials.
- Run migrations from a controlled maintenance environment with the correct installation's database URL. `workspace:init` and `auth:bootstrap` deliberately accept only loopback database access; use a secure local tunnel/maintenance session for initial provisioning. Public signup remains disabled.

Build/start the web/database starting point with `docker compose -p notio-oss-prod -f docker-compose.production.yml up -d --build`. Complete initial migrations and owner provisioning before allowing users. The web service runs as a non-root user and binds its published host port to loopback. PostgreSQL has no published host port in this configuration.

## Collaboration

Run `npm run collaboration` as a separate supervised Node.js 24 process using the same installation's database/authentication configuration. It binds to loopback and intentionally refuses a non-loopback listen address. Route the configured public WebSocket path through the same trusted TLS proxy to this host process. Preserve the browser's Origin header and session cookie; never log cookies. Validate the public path and HTTPS/WSS behavior with two synthetic accounts before real use. Containerizing the collaboration process needs a reviewed topology that preserves the loopback constraint; it is not supplied here.

## Data protection and operations

Keep database and media backups consistent, encrypt them as needed, and test restoration on an isolated instance. Establish retention rules for account/session/IP metadata, uploaded files, notification content, and browser draft storage. These are configuration/operational responsibilities, not a certification of legal compliance.

Set proxy request-size limits, timeouts, rate limits, and security headers for your deployment. Upload validation is not antivirus scanning; add a scanning/quarantine process if your threat model requires it. Do not send sensitive user data to external log/analytics services by default.

Retain `LICENSE`, `THIRD_PARTY_NOTICES.md`, `LICENSES/`, and the dependency inventory with deployed distributions. For MPL-covered code shipped to browsers, provide the corresponding source and modifications as required. Verify container image digests, operating-system advisories, and architecture support before publishing container releases. No container image has been published by this preparation task.
