# 🌏 Asia PvP Server List

![Astro](https://img.shields.io/badge/Astro-BC52EE?style=flat-square&logo=astro&logoColor=white)
![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=flat-square&logo=typescript&logoColor=white)
![Supabase](https://img.shields.io/badge/Supabase-3FCF8E?style=flat-square&logo=supabase&logoColor=black)
![GitHub Wiki](https://img.shields.io/badge/GitHub_Wiki-222222?style=flat-square&logo=github&logoColor=white)

[Visit the server list](https://as.minecraft.pe/) · [Browse the wiki](https://github.com/itzyongan/asia-pvp-server-list/wiki) · [Suggest a server](https://github.com/itzyongan/asia-pvp-server-list/issues/new?template=server.yml)

Find a Minecraft Java PvP server in Asia, check how many players are online, and copy the address straight into Minecraft. The directory covers both Premium and Cracked servers.

## ✨ Features

- 🔎 Search by address or filter by region, Duels, FFA, and Sandbox.
- ⭐ Find top picks and compare game mode availability.
- 📊 Sort by player count, recent trends, 24-hour peaks, or seven-day uptime.
- 📋 Copy a server address or check an alternative route before connecting.
- 🔗 Share a filtered list by copying its URL.

## Embed the server list

The [homepage](https://as.minecraft.pe/) automatically switches to a compact layout inside an iframe. Use a filtered directory URL to start with filters applied.

```html
<iframe src="https://as.minecraft.pe/" title="Asia PvP Server List"
  width="100%" height="720" loading="lazy" allow="clipboard-write"
  style="border: 0"></iframe>
```

## 🚀 Getting Started

### Prerequisites

Install Git and Node.js 24 with npm. The first page load and production build need access to GitHub.

### Installation

1. Clone the repository.

   ```bash
   git clone https://github.com/itzyongan/asia-pvp-server-list.git
   cd asia-pvp-server-list
   ```

2. Install dependencies and start Astro.

   ```bash
   npm ci
   npm run dev
   ```

3. Open [the local directory](http://localhost:4321/).

## 📁 Project Structure

```text
asia-pvp-server-list/
├── .github/              # CI, deployment and issue templates
├── docs/deployment.md    # Hosting and database setup
├── public/               # Icons and static files
├── scripts/              # Directory sync and server submissions
├── src/
│   ├── components/       # Filters, server cards and details
│   ├── layouts/          # Shared HTML shell
│   ├── lib/              # Site data and status clients
│   ├── pages/            # Homepage, JSON directory and sitemap
│   ├── scripts/          # Browser interactions and history charts
│   ├── shared/           # Wiki parsing and Java helpers used by the site and worker
│   └── styles/           # Fonts and layout
├── supabase/
│   ├── functions/        # Scheduled server refresh worker
│   └── migrations/       # Database changes in timestamp order
└── tests/
    ├── e2e/              # Desktop and mobile Playwright tests
    └── node/             # Directory and status provider tests
```

## ⚙️ How It Works

### Server Directory

Maintainers edit the [wiki homepage](https://github.com/itzyongan/asia-pvp-server-list/wiki). Astro validates its tables and builds a static directory and [JSON snapshot](https://as.minecraft.pe/servers.json). Each browser visit also checks the wiki directly, so edits appear after GitHub refreshes its cache. If that request fails, the page keeps the last built list.

### Live Status

The Supabase worker checks the wiki every five minutes and refreshes server status every minute. The browser receives live updates and checks alternative routes when you open a server. See the [deployment guide](docs/deployment.md) for setup and monitoring.

## 🛠️ Technologies Used

| Technology | Purpose |
| --- | --- |
| Astro | Static HTML and JSON generation |
| TypeScript and Zod | Parsing and validating wiki tables |
| Supabase | PostgreSQL, Edge Functions, Realtime and icon storage |
| Playwright | Desktop and mobile browser tests |

## 🔒 Privacy

You can browse without an account. The site caches recent status results in your browser and contacts GitHub, Supabase, and server status providers. Deployments can also enable Cloudflare Web Analytics and Sentry error reporting.

## 🤝 Contributing

[Suggest a server](https://github.com/itzyongan/asia-pvp-server-list/issues/new?template=server.yml) or join the [Discord community](https://discord.gg/TTAgYjXmkh). For code changes, fork the repository, create a branch, and run `npm test` and `npm run build` before opening a pull request.

## 👤 Author

Developed by [itzyongan](https://github.com/itzyongan).
