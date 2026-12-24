<p align="center">
  <a href="https://bluelearn.org">
    <img src="https://raw.githubusercontent.com/solarisael/bluelearn/32343c8b73f02c106208ee066171a191642213b3/.github/assets/logo.png" alt="Bluelearn" width="120" />
  </a>
</p>

<h1 align="center">Bluelearn</h1>

<p align="center">
  <strong>Free knowledge, structured from the ground up.</strong><br/>
  A nonprofit, open-source education platform where every concept maps to its prerequisites.
</p>

<p align="center">
  <a href="https://github.com/bluelearn-org/bluelearn/actions/workflows/ci.yml"><img alt="Upstream CI" src="https://img.shields.io/github/actions/workflow/status/bluelearn-org/bluelearn/ci.yml?branch=main&label=Upstream%20CI&style=flat-square"/></a>
  <a href="LICENSE"><img alt="Code: AGPL-3.0" src="https://img.shields.io/badge/code-AGPL--3.0-blue?style=flat-square"/></a>
  <a href="LICENSE-CONTENT"><img alt="Content: CC BY-SA 4.0" src="https://img.shields.io/badge/content-CC%20BY--SA%204.0-green?style=flat-square"/></a>
  <a href="https://discord.gg/bluelearnorg"><img alt="Discord" src="https://badgen.net/discord/members/bluelearnorg"/></a>
  <a href="https://github.com/bluelearn-org/bluelearn/stargazers"><img alt="Stars" src="https://badgen.net/github/stars/bluelearn-org/bluelearn?icon=github&color=yellow"/></a>
  <a href="https://github.com/bluelearn-org/bluelearn/network/members"><img alt="Forks" src="https://badgen.net/github/forks/bluelearn-org/bluelearn?icon=github"/></a>
  <a href="https://github.com/bluelearn-org/bluelearn/graphs/contributors"><img alt="Contributors" src="https://badgen.net/github/contributors/bluelearn-org/bluelearn?icon=github"/></a>
  <a href="https://github.com/bluelearn-org/bluelearn/pulls"><img alt="PRs welcome" src="https://img.shields.io/badge/PRs-welcome-005776?style=flat-square"/></a>
  <a href="https://bluelearn.org"><img alt="Homepage" src="https://img.shields.io/badge/site-bluelearn.org-005776?style=flat-square"/></a>
</p>

<p align="center">
  <a href="#-what-is-bluelearn"><b>What is it</b></a> ·
  <a href="#-watch-the-overview"><b>Overview</b></a> ·
  <a href="#-quick-start"><b>Quick start</b></a> ·
  <a href="#-project-layout"><b>Layout</b></a> ·
  <a href="#-tech-stack"><b>Stack</b></a> ·
  <a href="#-roadmap"><b>Roadmap</b></a> ·
  <a href="#-contributing"><b>Contributing</b></a> ·
  <a href="#-support-the-project"><b>Sponsor</b></a>
</p>

---

## 📚 What is Bluelearn

Most "free" knowledge online is organized for **retrieval**, not for **learning**.
You can look up what a Fourier transform is on Wikipedia in 30 seconds.
Actually learning it without a class? That's a week of figuring out what to read first.

Bluelearn is **a graph of concepts** where every page declares its
prerequisites. Hit a term you don't know? The prerequisite is one click
away. Community-written, optionally expert-verified, AGPL-3.0, free forever.

On this fork’s **`beta` branch**, you can [run Bluelearn Next locally](#run-the-preview).
Search the public catalogue, follow a path or draw your own map. You can
browse without signing in. Publishing and saving to an account require a
separate [local API](api/README.md).

**💬 [Join the Discord →](https://discord.gg/bluelearnorg)** · **🌐 [bluelearn.org →](https://bluelearn.org)** · **📺 [YouTube →](https://www.youtube.com/@blue-learn)**

---

## 🎥 Watch the overview

A 23-minute walkthrough of what Bluelearn is, why it's nonprofit, and how
the prerequisite graph changes how you read a concept page.

<p align="center">
  <a href="https://www.youtube.com/watch?v=qcRKmm3B25c">
    <img src="https://img.youtube.com/vi/qcRKmm3B25c/maxresdefault.jpg" alt="Bluelearn: 23-minute overview" width="640" />
  </a>
</p>

---

## 🚀 Quick start

### Run the preview

You need Git and [Bun](https://bun.sh/docs/installation) (tested with 1.4.4). No database or Rust installation is needed to browse the public catalogue.

```sh
git clone --branch beta --single-branch https://github.com/solarisael/bluelearn.git
cd bluelearn
bun tools/dev.ts
```

Already on the `beta` branch? Run `bun tools/dev.ts` from the repository root. The launcher installs dependencies from `app/bun.lock`, reuses them on subsequent runs and starts Astro. Press Ctrl+C to stop.

**No Bun?** With Node.js 22.23.4 or newer and npm, run `node tools/dev.ts` instead. This fallback installs from `app/package.json` without creating an npm lockfile. Use Bun for reproducible builds.

Open [Home](http://127.0.0.1:3045/), type **Godot** and press Enter. You should see a map of the search result. Catalogue reads need an internet connection. You can open planets and islands marked **Soon** while their illustrations are in progress.

- **Local sample:** `bun tools/dev.ts --seeded` starts the [sample preview](http://127.0.0.1:3044/) and requires a [local catalogue service](docs/architecture/infrastructure.md).
- **Sign-in and publishing:** start the [account API](api/README.md#start-locally) separately. The launcher never starts or migrates a database.

> **Before starting the API:** Use a disposable local Bluelearn database. The API applies migrations on startup. A blank PostgreSQL database is not enough. See the [database prerequisites](docs/architecture/database.md).

### Project guides

- [Find your way around](docs/project/overview.md): explore the map, save a place and return to a path.
- [Write a guide](docs/project/writing-guidelines.md): check a draft, publish an edition and understand verification.
- [Who decides what?](docs/project/governance.md): propose a change or challenge a decision.
- [Code of conduct](CODE_OF_CONDUCT.md): work together and report misconduct.

---

## 🗂️ Project layout

```text
bluelearn/
├── app/                Astro site, browser features and preview routing
│   ├── src/pages/      Home, Explore, Map, Library, Write and other screens
│   ├── src/atlas/      Planets, islands and prerequisite graphs
│   └── public/         Artwork and catalogue snapshots
├── api/                Rust account service
│   ├── src/            Sessions, drafts, publishing and saved work
│   ├── migrations/     Changes to an existing Bluelearn database
│   └── openapi.yaml    Account API contract
├── tools/dev.ts        Local preview launcher
└── docs/
    ├── project/        Using Bluelearn, writing and governance
    └── architecture/   Data, services, builds and rollback
```

**Why a monorepo?** A change to how a learner saves a guide can affect the
reader, the API and the database. Keeping them together lets a contributor
change the whole flow in one pull request.

### Architecture

| I want to… | Start here |
| --- | --- |
| Trace a search or save through the code | [Architecture overview](docs/architecture/overview.md) |
| Understand what a migration must preserve | [Database](docs/architecture/database.md) |
| Diagnose missing data, images or sign-in | [Infrastructure](docs/architecture/infrastructure.md) |
| Test a build or plan a release | [Deployment and rollback](docs/architecture/deployment.md) |
| Work on account requests | [Rust API setup](api/README.md) · [OpenAPI contract](api/openapi.yaml) |

---

## 🛠️ Tech stack

| Layer | Tech | What it does |
| --- | --- | --- |
| **Frontend** | Astro 7 · JavaScript · CSS | Builds static pages and runs search, navigation and interactive maps in the browser. |
| **Catalogue** | Vite preview routes · Bluelearn public API | Fetches guides, subjects and paths without an account. |
| **Account API** | Rust · Axum · SQLx | Handles sessions, private drafts, community editions, bookmarks and boards. |
| **Database and identity** | PostgreSQL · local Supabase Auth (GoTrue) | Stores account data and handles email verification and recovery in the local environment. |
| **Tooling** | Bun · Vite · Astro Check · Cargo | Runs the preview, checks the map layout and builds the site and API. |
| **HTTP contract** | [OpenAPI](api/openapi.yaml) | Describes the account routes, payloads and responses. |

The static build does not include Vite’s `/api/` and `/account/` routes.
See [Deployment and rollback](docs/architecture/deployment.md) before hosting it.

---

## 🧭 Roadmap

The wider Bluelearn project has three phases. These are project goals, not a list of features already available in this preview.

| Phase | Focus |
| --- | --- |
| **1 · The Core** | Prerequisite graph, verifier and moderator systems, open contribution workflow |
| **2 · Universal Access** | Internationalization, expert verification tools and a formal API |
| **3 · Decentralization** | Protocol extraction, self-hosting and independent mirrors |

Full roadmap: [bluelearn.org/roadmap](https://bluelearn.org/roadmap)

### Phase 3 R&D (bonus, not required)

The original roadmap explores a verifiable history of edits to canonical
guides using SUI, Move and Walrus. You don’t need any of these tools to run
or contribute to the preview.

---

## 🤝 Contributing

Read **[CONTRIBUTING.md](CONTRIBUTING.md)** for the full guide. The preview’s [governance draft](docs/project/governance.md) does not change the [public project’s rules](https://github.com/bluelearn-org/bluelearn/blob/main/CONTRIBUTING.md).

To contribute to this branch:

1. Find a [preview issue](https://github.com/solarisael/bluelearn/issues) or open one. [Report security problems privately](SECURITY.md).
2. Comment that you’d like to take it and confirm the target branch.
3. [Set up locally](#-quick-start) and open a draft PR early. For this preview, target `solarisael/bluelearn:beta`.
4. Ping `#open-development` on [Discord](https://discord.gg/bluelearnorg) anytime.

### Where you can help

- **Frontend:** Astro, JavaScript, CSS, interactive maps and accessible navigation.
- **Backend:** Rust, Axum, PostgreSQL, SQLx and Supabase Auth.
- **Content:** [Write a guide](docs/project/writing-guidelines.md), explain a prerequisite or offer another way to understand a topic.
- **Across the project:** accessibility, internationalization and performance on slow connections.

---

## 📈 Star history

<a href="https://www.star-history.com/?repos=bluelearn-org%2Fbluelearn&type=date">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="https://api.star-history.com/svg?repos=bluelearn-org/bluelearn&type=Date&theme=dark" />
    <source media="(prefers-color-scheme: light)" srcset="https://api.star-history.com/svg?repos=bluelearn-org/bluelearn&type=Date" />
    <img alt="Star history chart" src="https://api.star-history.com/svg?repos=bluelearn-org/bluelearn&type=Date" />
  </picture>
</a>

---

## 👥 Contributors

Thanks to everyone who has helped shape Bluelearn.

<a href="https://github.com/bluelearn-org/bluelearn/graphs/contributors">
  <img src="https://contrib.rocks/image?repo=bluelearn-org/bluelearn" alt="Contributors" />
</a>

---

## 💛 Support the project

Bluelearn is a California nonprofit. Donations help fund infrastructure,
editorial review and work to make content available offline in low-bandwidth
regions.

- **One-time / recurring donation** → [bluelearn.org/donate](https://bluelearn.org/donate)
- **Help in other ways** → star the repo, share the project, open an issue,
  send a PR

---

## 📊 At a glance

| | |
| --- | --- |
| **Stars** | ![Stars](https://badgen.net/github/stars/bluelearn-org/bluelearn?icon=github&color=yellow) |
| **Forks** | ![Forks](https://badgen.net/github/forks/bluelearn-org/bluelearn?icon=github) |
| **Open issues** | ![Issues](https://badgen.net/github/open-issues/bluelearn-org/bluelearn?icon=github) |
| **Open PRs** | ![PRs](https://badgen.net/github/open-prs/bluelearn-org/bluelearn?icon=github) |
| **Discord members** | ![Discord](https://badgen.net/discord/members/bluelearnorg) |

---

## 📜 License

- **Code**: [AGPL-3.0-or-later](LICENSE). Any service that exposes this code over a network must publish its source.
- **Content**: [CC BY-SA 4.0](LICENSE-CONTENT). Concept pages and editorial material remix freely with attribution and share-alike.

By contributing you agree your work is licensed under the applicable
license above. See [CONTRIBUTING.md](CONTRIBUTING.md#review-process)
for sign-off details.

<p align="center">
  <sub>Built openly · <a href="https://bluelearn.org">bluelearn.org</a> · <a href="https://discord.gg/bluelearnorg">Discord</a> · <a href="https://github.com/bluelearn-org">GitHub</a></sub>
</p>
