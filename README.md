# workbench

Remote development stack, reachable only from your Tailscale network:

| Address | What it is |
|---|---|
| `https://ai.<tailnet>.ts.net` | OpenChamber, a web UI for OpenCode agents |
| `https://code.<tailnet>.ts.net` | VS Code in the browser (code-server) |
| `https://task.<tailnet>.ts.net` | backlog-mcp, the task tracker and memory shared by you and the agents |

There are no passwords: access is controlled by the Tailscale policy (step 1).

**Install first:** [just](https://just.systems/man/en/packages.html), [Docker Engine](https://docs.docker.com/engine/install/)
and [Docker Compose](https://docs.docker.com/compose/install/) 2.23.1 or newer.

```
justfile           → the `just run` command
docker-compose.yml
.env.example       → copy to .env (secrets, not in git)
config/opencode/   → OpenCode config: opencode.jsonc, AGENTS.md, skills/, agents/, commands/
config/caddy/      → project picker for VS Code
```

Projects and service data live in Docker volumes, listed at the end of `docker-compose.yml`.

## Setup

### 1. Tailscale

In the [admin console](https://login.tailscale.com/admin):

1. **DNS**: enable **MagicDNS** and **HTTPS Certificates**.
2. **Access controls**: add these entries to the existing sections and leave the other rules as they are:

   ```jsonc
   "tagOwners": {
     "tag:workbench": ["autogroup:admin"]
   },
   "grants": [
     // your Tailscale login instead of you@example.com
     { "src": ["you@example.com"], "dst": ["svc:ai", "svc:code", "svc:task"], "ip": ["443"] }
   ]
   ```

   If the policy also has an "allow all" rule (the default), the whole tailnet can open these addresses.
3. **Services → Advertise → Define a Service**: create `ai`, `code` and `task`, each with the endpoint `tcp:443`.
4. **Settings → Keys → Generate auth key**: one-off, with the `tag:workbench` tag.

### 2. Start

On the machine that will run the stack, create `.env` and fill in every variable; the comments there explain them:

```bash
cp .env.example .env
```

Then start the stack:

```bash
just run
```

### 3. Approve the services

In **Services** in the admin console, open `ai`, `code` and `task` and click **Approve** next to the `workbench` machine.
This is needed once. The first visit to each address takes a few seconds while Tailscale issues the certificate.

### 4. Git access

The agents and VS Code share one SSH key, created on the first start. Add it to your
[GitHub account](https://github.com/settings/keys):

```bash
docker compose exec openchamber cat .ssh/id_ed25519.pub
```

### 5. First project

1. Clone a repository from the OpenChamber or VS Code terminal, one folder per project:

   ```bash
   cd /home/openchamber/workspaces && git clone git@github.com:<owner>/<project>.git
   ```

2. **OpenChamber**: connect an LLM provider in **Settings → Providers**, add `/home/openchamber/workspaces/<project>`
   as a project, pick a model and send a message. Use a separate API key for this stack: the agents can read it.
   The built-in `opencode` provider also offers free models, but they send your code to OpenCode's servers.
3. **VS Code**: open the address and choose the project. Only whole projects can be opened: a subfolder leads to its project.

### 6. Backlog

The agents already know when and what to write to the backlog: OpenCode loads the rules from `config/opencode/AGENTS.md`
in every project. For each new project, ask the agent once:

> Register this project in the backlog: check `whoami`, then create the project with the current directory as its root.

It should appear at `https://task.<tailnet>.ts.net`. From then on the agent searches the backlog before a task,
files and claims tasks, and saves agreements as notes. For larger work, name a skill in your request:

| Skill | Use it to |
|---|---|
| `backlog:planning` | turn a large request into an epic with tasks |
| `backlog:autopilot` | carry out an epic without supervision |
| `backlog:triage` | clean up the board: statuses, priorities, duplicates |

The rules are a copy of the ones shipped with backlog-mcp. After updating its image, refresh them:

```bash
docker compose exec -T backlog sh -c 'cat /app/.venv/lib/python*/site-packages/backlog_mcp/global_rules.md' > config/opencode/AGENTS.md
```

This overwrites the file, so keep your own rules in a separate file and list it in `instructions` in `opencode.jsonc`.

## Day-to-day

To start the stack or apply any change in this repository or in `.env` (skills, agents, configs):

```bash
just run
```

Running agent sessions and terminals are interrupted; projects and data stay in the volumes.

**`docker compose down -v` deletes the volumes**, including the projects, tasks and the SSH key. Without `-v` they are kept.

## Good to know

- The project restriction in VS Code applies to its window, it is not a sandbox: the terminal works as usual.
- The service names and the tailnet name appear in public certificate logs. This does not give anyone access.
