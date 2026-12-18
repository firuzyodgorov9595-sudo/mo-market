# MO MARKET

Multi-vendor marketplace for Tajikistan (Tajik / Russian, TJS). Launch area: Jaloliddini Balkhi district; more cities/districts are added from the admin dashboard.

Stack: Node/Express API + PostgreSQL (SQL migrations in `server/migrations`), React (Vite) PWA served by the same process. Images are stored in PostgreSQL (persistent without a volume).

## Run locally
    docker compose up -d            # PostgreSQL
    cp .env.example .env            # set JWT_SECRET, ADMIN_PHONE, ADMIN_PASSWORD
    npm install && npm run build && npm start     # http://localhost:8080
    npm test                        # needs database `momarket_test` (createdb)

## Railway
Add the PostgreSQL template, set on the service: `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `JWT_SECRET`, `ADMIN_PHONE`, `ADMIN_PASSWORD`. Health check: `/health`. Migrations and seeding run at startup. The admin account is created only from env vars; no credentials are in the code.

## Roles
customer, seller (needs admin approval), courier (needs admin approval), admin.
Commission priority: store override > category rate > global default. Promo discounts are platform-funded. Profit = commission + delivery margin + ads/subscriptions − promo cost − expenses.

## Not enabled / TODO
- Alif and Dushanbe City: interface only (`server/payments.js`); disabled until authorized merchant credentials exist and adapters are implemented. Only cash on delivery works.
- Pharmacy category is locked (`pharmacy_enabled=false`) until legal/licensing is verified.
- MO FOOD is a labelled demo store with sample products; remove it from the admin dashboard before real launch.
- Android: the PWA is installable; wrap with Trusted Web Activity (Bubblewrap/PWABuilder) using the deployed URL and `manifest.webmanifest`.
- No SMS/push notifications (in-app only); no payment/withdrawal automation; points are earned but redemption is not implemented.
