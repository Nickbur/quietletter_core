<p align="center">
    <img src="docs/icon.png" width="96" height="96" alt="Quietletter">
</p>

<h1 align="center">Quietletter Core</h1>

<p align="center">
    <strong>The server of Quietletter, to run on your own machine.</strong><br>
    A zero-knowledge dead man's switch.
</p>

<p align="center">
    <a href="https://quietletter.burakov.net"><strong>Quietletter</strong></a>
    &nbsp;/&nbsp;
    <a href="https://docs.burakov.net/quietletter/self-hosting">Run your own instance</a>
    &nbsp;/&nbsp;
    <a href="SECURITY.md">Report a vulnerability</a>
</p>

You write messages, add files and secrets, pick who gets them and check in on a schedule. If you stop checking in, the server warns you during a grace period of at least 48 hours, and after that it sends each recipient what you prepared. The Quietletter app for the web, iOS and Android connects to your instance. One instance serves one person, with no accounts and no paid features.

<p align="center"><img src="docs/screenshots/switches-dark.png" width="300" alt="Quietletter app showing switches in Active, Grace period, Fired and Disarmed states"></p>

## What it does

- Keeps every switch's state and deadline on the server, so your phone can be off for the whole grace period.
- Sends warnings at the hours you choose inside the grace period, in up to 20 steps.
- Puts readable messages straight into the email. Encrypted files, secrets and private pages open from a private link and decrypt in the recipient's browser.
- Publishes a plaintext page at `/p/<slug>` when a switch fires, if you create that action through the API. The hosted service doesn't offer public pages.
- Exports every live switch to one file that imports into another instance or into the hosted service.

Each switch has a check-in cadence, a grace period and its warnings. The app offers the Paranoid, Balanced and Legacy presets, or you set your own values. On iOS and Android it also reminds you on the device before a deadline. Nothing but a missed check-in fires a switch.

<p align="center"><img src="docs/screenshots/switch-detail-dark.png" width="300" alt="Switch detail with a check-in countdown, schedule, recipients and actions"> <img src="docs/screenshots/editor-dark.png" width="300" alt="Switch editor with a custom check-in cadence, grace period and warnings at 0 and 72 hours"></p>

Email is the warning channel that works on a self-hosted instance. Push and SMS steps are written to the server log, ready for you to connect a provider.

## Run it

You need Docker with Compose, a domain with HTTPS and an SMTP account.

```bash
git clone https://github.com/Nickbur/quietletter_core.git
cd quietletter_core
cp env/env.prod .env
# fill in every REPLACE_ME value: owner token, public URL, your email and SMTP
docker compose up --build -d
```

That starts PostgreSQL and the server, applies the migrations and listens on port 8080. Put a reverse proxy with TLS in front of it (Caddy, nginx or Traefik), because the server speaks plain HTTP and the app connects over HTTPS.

Generate the owner token with `openssl rand -hex 32`. The server won't start while any value still holds its `REPLACE_ME` placeholder. It can't check that your SMTP account works, so send yourself a warning before you rely on it: a wrong host or password shows up only when an email fails. For a test run, empty `SMTP_HOST`, `SMTP_USER`, `SMTP_PASS` and `MAIL_FROM`, and mail is printed to the console.

Without Docker you need Node.js 24.16 or newer and PostgreSQL:

```bash
npm install
npm run build
npm run db:migrate:prod
npm start
```

The step-by-step guide is [Run your own instance](https://docs.burakov.net/quietletter/self-hosting). Settings, backups, upgrades and the API are in [Configure, operate and API](https://docs.burakov.net/quietletter/running-your-instance).

## Connect the app

Get Quietletter for the web, iOS or Android at [quietletter.burakov.net](https://quietletter.burakov.net). In the app, open Settings and choose Self-hosted instance, or tap Connect your instance on the sign-in screen. Enter your instance URL and owner token. The app signs out of the hosted account on that device and reloads against your server. Choosing Use the hosted service in the same place switches it back.

## How it works

1. You prepare a switch in the app: title, schedule, recipients and actions.
2. The app encrypts what has to stay private. A fresh key locks each item and your passphrase wraps that key, so only ciphertext and the wrapped key leave the device.
3. The server checks deadlines every 60 seconds by default. It moves overdue switches into the grace period, sends the warnings that are due and fires the switches whose grace period has ended.
4. Each recipient gets an email. Encrypted items open on your instance's release page, where the recipient types the passphrase you gave them.

<p align="center"><img src="docs/screenshots/release-dark.png" width="300" alt="Recipient release page with a readable letter and a locked encrypted secret"></p>

The release page takes its decryption code and fonts from your instance, nothing from a CDN. Release links and stored content are deleted 90 days after a switch fires (`FIRE_RETENTION_DAYS`). Public pages stay up.

## What the server can see

Encrypted items are zero-knowledge. The content is sealed with XChaCha20-Poly1305, and its key is wrapped with a key derived from your passphrase with Argon2id. The server never gets the passphrase, so a lost one can't be recovered.

Delivery needs metadata, and that part is readable: titles, schedules, state, recipients (email, name, phone), action types, message subjects, and file names, types and sizes. Messages you mark as readable and public pages are stored and sent as plain text. Your SMTP provider sees the emails.

A database dump holds all of that, plus the ciphertext and wrapped keys, so a weak passphrase can be guessed offline. Use long passphrases (the app asks for at least 12 characters). Details are in [Encryption and privacy](https://docs.burakov.net/quietletter/zero-knowledge).

## Keeping it running

An instance is only as reliable as its machine and the person looking after it. Back up the database, keep the domain and certificate alive, and make sure someone else knows how to keep it going.

While the server is down it sends no warnings and fires nothing. When it comes back, the next sweep catches up, and a switch whose grace period ended during the outage fires right away, without the warnings it missed.

## Development

The server is TypeScript on Fastify 5, with Drizzle ORM and PostgreSQL 17, Nodemailer for SMTP and Vitest for tests. It needs no Redis, queue or external scheduler. To drive the sweep from cron instead, set `SWEEP_INTERVAL_SECONDS=0` and run `node dist/sweep.js`.

`npm run switch_to_dev` followed by `npm run serve` starts a local instance in Docker with mail printed to the console. `npm run fix` applies the Prettier and ESLint fixes. `npm run build` is the gate: formatting, lint, a check on text and styles, types, tests with coverage thresholds, then the compile to `dist/`.

Bug reports go to [GitHub issues](https://github.com/Nickbur/quietletter_core/issues). A pull request is merged after you sign the [Contributor License Agreement](CLA.md), and [CONTRIBUTING.md](CONTRIBUTING.md) lists what a change has to meet. Report vulnerabilities privately, as [SECURITY.md](SECURITY.md) describes.

## License

[GNU Affero General Public License v3.0](LICENSE). You can run, study, change and share the code. If you run a modified version for others over a network, the AGPL requires you to offer them its source.

The Quietletter app is a separate product and isn't part of this repository. I build both: [burakov.net](https://burakov.net).

<p align="center">
    <sub>Made by <a href="https://burakov.net">burakov</a> / <a href="https://quietletter.burakov.net">Quietletter</a> / <a href="https://docs.burakov.net/quietletter">Docs</a> / <a href="https://github.com/Nickbur/quietletter_core/issues">Issues</a></sub>
</p>
