# Testing

Use Node.js 24 and npm 11.19.0. Run `npm ci --strict-peer-deps` and `npm run db:generate` first. All fixtures must be synthetic.

## Fast checks

```sh
npm run check:publication
npm run typecheck
npm run lint
npm test
npm run build
npm audit
```

The unit/component suite covers validation, database views, sharing controls, navigation, comments, recovery, media storage, and access-audit safeguards. The build does not require an existing production database. Live browser accessibility and visual acceptance are separate work; a green unit suite does not establish full accessibility.

## PostgreSQL integration tests

Use an entirely disposable local PostgreSQL 18 cluster. The account needs database creation rights. The access-audit end-to-end suite additionally creates temporary roles and requires a disposable administrator account. Never set these variables to an existing development or production cluster.

PowerShell:

```powershell
$env:NOTIO_TEST_DISPOSABLE_CLUSTER = '1'
$env:NOTIO_TEST_ADMIN_URL = 'postgresql://test_admin:YOUR_DISPOSABLE_PASSWORD@127.0.0.1:55440/postgres'
npm run test:integration
$env:P0120_TEST_DISPOSABLE_CLUSTER = '1'
$env:P0120_TEST_ADMIN_URL = $env:NOTIO_TEST_ADMIN_URL
npm run test:audit:e2e
```

POSIX shell:

```sh
export NOTIO_TEST_DISPOSABLE_CLUSTER=1
export NOTIO_TEST_ADMIN_URL='postgresql://test_admin:YOUR_DISPOSABLE_PASSWORD@127.0.0.1:55440/postgres'
npm run test:integration
P0120_TEST_DISPOSABLE_CLUSTER=1 P0120_TEST_ADMIN_URL="$NOTIO_TEST_ADMIN_URL" npm run test:audit:e2e
```

The integration runner deliberately ignores `.env` and `DATABASE_URL` when choosing its target. It accepts only a loopback control URL for `/postgres`, without URL options, and requires explicit disposable-cluster acknowledgement. It creates a random empty database from `template0`, applies migrations twice, runs the integration suite, and removes only its own database. No existing database is copied. The separate access-audit end-to-end runner has equivalent local/disposable safeguards and synthetic fixtures.

Test-only credentials and temporary database names are not production secrets. Do not retain logs containing private application data. The committed security report records which checks were actually run.
