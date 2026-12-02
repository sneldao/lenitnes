# LENITNES agent notes

## Verification

- API tests: `npm run test --workspace=@lenitnes/api`
- All typechecks: `npm run typecheck`
- Lint: `npm run lint` (warnings are currently tolerated; errors are not)
- Web production build: `npm run build --workspace=@lenitnes/web`
- Whitespace check before commit: `git diff --check`

## Local database bootstrap

Use the project `DATABASE_URL` rather than printing or changing credentials:

```bash
npm run migrate --workspace=@lenitnes/api
npm run migrate:followup --workspace=@lenitnes/api
```

`migrate` intentionally applies `db/seed/positions.sql` after `db/schema.sql`;
the scorecard requires the `positions` table even though production deploys
historically applied that file separately.

## Web dev server

`npm run dev:web` uses webpack because the default Turbopack path currently
fails to compile the existing `next/font/google` setup in `apps/web/src/app/layout.tsx`.
Use `npm run dev:turbopack --workspace=@lenitnes/web` only when checking whether
that upstream issue is fixed.

For local production-mode testing, rebuild with the local API rewrite because
Next embeds rewrites at build time:

```bash
API_INTERNAL_URL=http://localhost:4000 npm run build --workspace=@lenitnes/web
npm run start --workspace=@lenitnes/web
```

## Marketplace demo secrets

Generated local credential files must stay untracked:

- `apps/.x402-payer.json`
- `apps/.x402-market-sellers.json`
- `apps/api/.market-seed-keys.json`

Verify with `git check-ignore -v <path>` before committing marketplace work.
