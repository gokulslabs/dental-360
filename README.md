# Dental 360

Website for Dental 360, a multi-speciality dental clinic in Vellore.

## Development

```sh
bun install
bun run dev
```

## Hosting

Set `SITE_URL` to the public origin, for example `https://dental360.example`, so canonical links and the sitemap use the live domain. Railway and Vercel domains are used when `SITE_URL` is unset.

Railway builds the Dockerfile and listens on `PORT`. Vercel uses `vercel.json`, which builds the Nitro Vercel preset. Locally, `bun run build` produces the Node server and `bun run start` runs it.

## Built with

- TanStack Start
- TypeScript
- React
- Tailwind CSS

## Local Dentara integration

The contact page links to shared online booking at `/book`. Staff sign-in is
available at `/practice`. Keep these routes on the same verified hostname as
the Dental 360 site so the shared platform can resolve and authenticate the clinic.

For the loopback rehearsal, provision and activate the synthetic tenant with
origin `http://dental360.localhost:4357`. Run the shared Dentara Node build on
`127.0.0.1:4360` with its read-only registry credential and provisioned clinic
runtime credential. In separate terminals, run:

```sh
npm run build
HOST=127.0.0.1 PORT=4361 node .output/server/index.mjs
npm run preview:tenant
```

Open [Dental 360](http://dental360.localhost:4357). The rehearsal edge routes
`/book`, `/practice`, `/admin`, `/api`, `/_serverFn`, `/assets`, and
`/clinic-favicon.png` to Dentara and sends other paths to this public site.
This repository builds its own assets under `/dental360-assets/`.

For hosted use, configure the equivalent split at the approved HTTPS ingress
and preserve the browser Host and Origin. Use verified DNS and TLS and follow
the platform's white-label deployment runbook. The rehearsal edge is
loopback-only.
