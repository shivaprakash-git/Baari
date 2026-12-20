# Baari

**Hold your place in line without standing in it.**

No-install web app that turns overnight hospital pavement queues into a calm numbered digital queue.

## Quick Start (Real Mode Across Phones)

```bash
npm install
npm run dev:lan
```

Open the printed `Open on phones: http://<LAN-IP>:5173` URL (or scan the gate poster QR from any phone on the same Wi-Fi). See [docs/PHONE_TESTING.md](docs/PHONE_TESTING.md) for Windows Firewall rules.

## What Is Automatic vs. Operator-Tap
- **Automatic**: in-app token-page alert (banner, vibration, chime, optional browser Notification) and AWS SNS Transactional SMS when `SMS_ENABLED=true`.
- **Operator-tap (works today, zero registration)**: **Call** (`tel:`), **SMS** (`sms:` prefilled), **WhatsApp** (`wa.me` prefilled), and **Copy message** links on every token row with a phone number.
- Baari does **not** promise automated voice calls.

## Documentation
- [PRD](docs/PRD.md) & [Reconciliation](docs/PRD_RECONCILIATION.md)
- [Decisions & Design System](docs/DECISIONS.md)
- [Phone Testing Guide](docs/PHONE_TESTING.md)
- [SMS Setup (SNS Sandbox & India DLT)](docs/SMS_SETUP.md)
- [Weather Verification (Open-Meteo)](docs/WEATHER.md)

## Commands
- `npm run dev:lan` — real API + web on LAN IPv4 for real-phone QR testing
- `npm run api:dev` — local API server on `http://127.0.0.1:3001`
- `npm run typecheck` / `npm run lint` / `npm run test` / `npm run build`
- `npm run size` — enforces bundle budget (`<= 50 KB gz` shell, `<= 80 KB gz` join+token)
- `npm run e2e` / `npm run a11y` / `npm run lighthouse`
