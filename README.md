# workbench

Remote development stack, reachable only from your Tailscale network:

| Address | What it is |
|---|---|
| `https://agent.<tailnet>.ts.net` | OpenChamber, a web UI for OpenCode agents |
| `https://code.<tailnet>.ts.net` | VS Code in the browser (code-server) |
| `https://memory.<tailnet>.ts.net` | backlog-mcp, the task tracker and memory shared by you and the agents |

There are no passwords: access is controlled by the Tailscale policy (step 1).

**Install first:** [just](https://just.systems/man/en/packages.html), [Docker Engine](https://docs.docker.com/engine/install/)
and [Docker Compose](https://docs.docker.com/compose/install/) 2.23.1 or newer.

```
justfile                        → the `just run` and `just key` commands
docker-compose.yml
.env.example                    → copy to .env (secrets, not in git)
services/openchamber/Dockerfile → OpenChamber image with Claude Code
services/openchamber/opencode/  → OpenCode config: opencode.jsonc, skills/, agents/, commands/
services/caddy/                 → project picker for VS Code
AGENTS.md                       → rules for changing this repository
```

Projects and service data live in Docker volumes, listed at the end of `docker-compose.yml`.

The services share a Docker network and reach each other by service name, for example `http://backlog:3009`. No ports are
published on the host: from outside, Tailscale is the only way in.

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
     { "src": ["autogroup:owner"], "dst": ["svc:agent", "svc:code", "svc:memory"], "ip": ["443"] }
   ],
   "autoApprovers": {
     "services": {
       "svc:agent": ["tag:workbench"],
       "svc:code": ["tag:workbench"],
       "svc:memory": ["tag:workbench"]
     }
   }
   ```

   This opens the addresses only to the tailnet owner. If your role on the **Users** page is not Owner, put your login in `src`.
   If the policy also has an "allow all" rule (the default), the whole tailnet can open these addresses.
3. **Services → Advertise → Define a Service**: create `agent`, `code` and `memory`, each with the endpoint `tcp:443`.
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

The first visit to each address takes a few seconds while Tailscale issues the certificate. If an address does not open,
check in **Services** in the admin console that the `workbench` machine is approved for it.

### 3. Git access

The agents and VS Code share one SSH key, created on the first start. It gives access to repositories and signs all commits
and annotated tags. `just run` prints the public key at the end; `just key` prints it again.

Add it to your [GitHub account](https://github.com/settings/keys) twice: as an **Authentication Key** and as a
**Signing Key**. On another Git host, add it to your account for both purposes too. A deploy key of a single repository is
not enough: commits signed with it are not shown as verified.

The host itself needs no setup: it is trusted automatically on the first connection.

### 4. First project

1. Clone a repository from the OpenChamber or VS Code terminal, one folder per project:

   ```bash
   cd /home/openchamber/workspaces && git clone git@github.com:<owner>/<project>.git
   ```

2. **OpenChamber**: connect an LLM provider in **Settings → Providers**, add `/home/openchamber/workspaces/<project>`
   as a project, pick a model and send a message. Use a separate API key for this stack: the agents can read it.
   The built-in `opencode` provider is turned off in `opencode.jsonc` (`policies`): its free models send your code to
   OpenCode's servers.

   To use a Claude subscription instead of an API key, open the project, connect **Claude Agent** in
   **Settings → Providers** and press the sign-in button next to the account: it runs `claude auth login` in the
   OpenChamber terminal, where you finish signing in. If there is no button, run the command there yourself.
   The login is kept in a volume, and the agents can read it too.

3. **VS Code**: open the address and choose the project. Only whole projects can be opened: a subfolder leads to its project.

### 5. Backlog

Nothing to install: OpenCode is connected to the backlog and loads its rules from the backlog-mcp repository on every start
(`instructions` in `services/openchamber/opencode/opencode.jsonc`). For each new project, ask the agent once:

> Register this project in the backlog: check `whoami`, then create the project with the current directory as its root.

It should appear at `https://memory.<tailnet>.ts.net`. From then on the agent searches the backlog before a task,
files and claims tasks, and saves agreements as notes. For larger work, name a skill in your request:

| Skill | Use it to |
|---|---|
| `backlog:planning` | turn a large request into an epic with tasks |
| `backlog:autopilot` | carry out an epic without supervision |
| `backlog:triage` | clean up the board: statuses, priorities, duplicates |

To add your own rules for all projects, create `services/openchamber/opencode/AGENTS.md`.

## Day-to-day

To start the stack or apply any change in this repository or in `.env` (skills, agents, configs):

```bash
just run
```

Running agent sessions and terminals are interrupted; projects and data stay in the volumes.

To update OpenChamber or Claude Code, change its version in `services/openchamber/Dockerfile` and run `just run`.

**`docker compose down -v` deletes the volumes**, including the projects, tasks, the SSH key and the Claude login. Without `-v` they are kept.

## Good to know

- The first SSH connection to a host trusts its key without comparing fingerprints. If the key changes later, ssh refuses
  to connect.
- The agents can use the signing key, so a signature means that the commit was made in this stack, not that you reviewed it.
- The project restriction in VS Code applies to its window, it is not a sandbox: the terminal works as usual.
- `/proxy/<port>/` in VS Code opens only the servers started in its own terminal, not those started by an agent in
  OpenChamber: each container has its own `localhost`.
- The service names and the tailnet name appear in public certificate logs. This does not give anyone access.
