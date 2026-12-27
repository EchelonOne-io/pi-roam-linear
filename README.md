# Linear Issues for Pi Roam

A Pi Roam plugin (`brandon.linear-issues`) that lets you browse your Linear projects and issues directly inside Pi Roam, create a git branch or worktree for any issue, and keep issues persistently linked to their branches.

## Preview

![Projects overview and active linked branches](docs/images/projects-overview.svg)

![Issue branch drawer with rendered Markdown and git status](docs/images/issue-branch-drawer.svg)

## Features

- **Project-first browsing:** Loads your Linear projects in a searchable grid showing state, progress percentage, team keys, and lead — plus a **No project** card for unassigned issues.
- **On-demand paginated issue loading:** Selecting a project fetches its active issues (paginated in batches of 100, up to 500) with **All active / Assigned to me** filtering, instant search (ID, title, team, labels), and sorting (**Priority**, **Updated**, **ID**).
- **Rich issue view:** Priority indicator dots, monospace issue IDs, color-coded state pills, label chips, and rendered **Markdown** issue descriptions inside the launch drawer (headings, bold/italic, inline code, code blocks, links, blockquotes, lists, and task checkboxes).
- **Git branch & worktree creation:**
  - Auto-generates a safe branch name from the issue ID and title (e.g. `eng-123-fix-login-timeout`).
  - Inline **Browse…** repository folder browser with quick-jump pills, instant filtering, `git` repo badges, and a **Default code folder** setting in **Settings**.
  - Supports **New branch** (`git checkout -b`) and **Git worktree** (`git worktree add`).
  - Optionally specify a **base branch**.
  - **Live repo inspection:** Shows the current branch and uncommitted change count, and suggests using a worktree when the working tree is dirty.
  - One-click **Copy issue prompt** and **Copy git command** buttons.
- **Persistent issue ↔ branch linking:**
  - Creating (or checking out) a branch automatically links it to the Linear issue on the board.
  - Linked issues show a green `⎇ branch-name` badge in the issue list, a **Linked to** banner with **Unlink** in the drawer, and a summary list above the Projects grid.
  - Links are exposed in `BoardKind` state (`links`), so Pi Roam agents can read which issues map to which branches.
- **Side panel & full-page views:** Opens either as a full view (`+ New → Linear Issues`) or as a **side panel/tab** beside any session (`+ → Linear Issues`), staying mounted when switching tabs.
- **Server-side API key storage:** Your Linear personal API key is stored only on the Pi Roam server (`thingValue`), never sent back to the browser.

## Setup

### 1. Install the plugin in Pi Roam

From a local folder:

1. Clone or place this repository somewhere outside Pi Roam's internal plugin roots (e.g. `~/plugins/linear-issues`).
2. Install dependencies:
   ```sh
   cd ~/plugins/linear-issues
   npm install --ignore-scripts
   ```
3. In Pi Roam, open **Plugins → Add plugin** (or install the folder source) pointing to `~/plugins/linear-issues`, then click **Apply**.

### 2. Add a Linear Issues board

1. In **Global** (recommended so every project and session can use it) or inside a specific project/session, click **+ New → Linear Issues** (or `Cmd+K` → **New thing… → Linear Issues**).
2. Create a personal API key in Linear (**Settings → Security & access → Personal API keys**).
3. Paste the key (`lin_api_...`) into the board setup screen and click **Save API key**.

### 3. Start working on an issue

1. Pick a **Linear project** (or **No project**).
2. Click an issue (or **Start work**) to open the branch drawer.
3. Enter your **Repository folder** (click **Save default** so you only enter it once).
4. Choose **New branch** or **Git worktree**, edit the branch name if desired, and click **Create branch** / **Create worktree**.
5. Use **Copy issue prompt** to paste the issue context, URL, branch, and folder straight into a session.

### 4. Open as a side panel in any session

Inside a session, click the **`+`** tab button → **Linear Issues** to keep it open beside your conversation. It automatically uses the board configured at Global (or in the current project/session).

## Permissions

| Role | Tick | Can do |
| --- | --- | --- |
| Viewer | `read` | View configuration status, default folder, links, projects, issues, and repo status |
| Participant | `work` | Everything in `read`, plus create/checkout branches & worktrees and unlink issues |
| Editor | `configure` | Everything in `work`, plus set/clear the Linear API key and save the default repo folder |

## Project Structure

- `plugin.json` — plugin manifest (`brandon.linear-issues`)
- `plugin.ts` — plugin name maker
- `contract.ts` — shared schemas, `BoardKind` state (`configured`, `defaultFolder`, `links`), methods, and ticks
- `server.ts` — server facet (private API key storage, Linear API calls, git inspection, branch/worktree creation, link persistence)
- `linear-api.ts` — Linear GraphQL client (paginated projects & issues) and branch name helpers
- `git.ts` — safe `git` repository inspection, branch checkout/creation, and worktree management
- `web.tsx` — React UI (Projects grid, project issues list, branch drawer, linked badges, and session side panel)
- `board.module.css` — styling (light/dark mode aware)
- `messages.ts` — UI copy (English and German)
- `test/server.test.ts` — server unit & integration tests (including real git branch/worktree creation and link persistence)

## Development

```sh
npm install --ignore-scripts
npm run format        # Biome formatting
npm run check         # TypeScript, Biome, and pi-roam plugin check
npm test              # Server tests (node:test)
npm run test:page     # Component tests in Chrome/Chromium (optional)
```

After making edits, click **Apply** on the **Plugins** page in Pi Roam to reload both server and web facets.

> Note: `pi-roam plugin check` requires Node `26.15.1+`. If your shell uses an older Node version, you can still run `npx tsc -p . && npx biome check --error-on-warnings . && npm test`.

## License

MIT
