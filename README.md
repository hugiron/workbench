# workbench

Remote development stack, reachable from your Tailscale network:

| Address | What it is |
|---|---|
| `https://agent.<tailnet>.ts.net` | OpenChamber, a web UI for OpenCode agents |
| `https://code.<tailnet>.ts.net` | VS Code in the browser (code-server) |
| `https://memory.<tailnet>.ts.net` | backlog-mcp, the task tracker and memory shared by you and the agents |

There are no passwords: access is controlled by the Tailscale policy (step 1). Optionally, the same services also open in any
browser through Cloudflare, after a login there (step 5).

**Install first:** [just](https://just.systems/man/en/packages.html), [Docker Engine](https://docs.docker.com/engine/install/)
and [Docker Compose](https://docs.docker.com/compose/install/) 2.23.1 or newer.

```
justfile                        → the `just run`, `just key` and `just tunnel` commands
docker-compose.yml
.env.example                    → copy to .env (secrets, not in git)
services/openchamber/README.md  → setting up OpenChamber after the installation
services/openchamber/Dockerfile → OpenChamber image with Claude Code, Antigravity CLI and mise
services/openchamber/opencode/  → OpenCode config: opencode.jsonc, skills/, agents/, commands/
services/openchamber/extensions/ → OpenChamber extensions, built into the image: voice mode
services/caddy/                 → project picker for VS Code
services/backlog/Dockerfile     → backlog-mcp image with a fix for the login through Cloudflare
services/gitlab-runner/         → config of the GitLab runner
services/docker-cleanup/        → daily cleanup of the Docker of this machine, runs together with the GitLab runner
AGENTS.md                       → rules for changing this repository
```

Projects and service data live in Docker volumes, listed at the end of `docker-compose.yml`.

The services share a Docker network and reach each other by service name, for example `http://backlog:3009`. No ports are
published on the host: from outside, the only ways in are Tailscale and, if you turn it on, the Cloudflare tunnel.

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

### 4. OpenChamber

Go through [Setting up OpenChamber](services/openchamber/README.md): LLM provider, voice input, voice mode, backlog
rules and the first project.

To open a project in VS Code, open the address and choose it. Only whole projects can be opened: a subfolder leads to its
project.

### 5. Access without Tailscale (optional)

For a browser where Tailscale cannot be installed, such as the one in a car. The services get a second set of addresses,
`agent.`, `code.` and `memory.<your domain>`, open to the internet behind a Cloudflare Access login. The Tailscale addresses keep
working without a login.

Before turning it on, note that:

- The Access login is the only lock: whoever passes it gets a terminal, your code and the SSH key. Turn on two-factor
  authentication for your Cloudflare account and your mailbox.
- Cloudflare decrypts the traffic on its side, so technically it can see it.

You need a domain [added to Cloudflare](https://developers.cloudflare.com/fundamentals/manage-domains/add-site/); the free plan is
enough. Use the domain itself, not a subdomain: the free certificate does not cover `agent.dev.example.com`.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com/), open **Zero Trust** and choose a team name. The Free plan also asks
   for payment details.
2. To log in with a code from an email, add **One-time PIN** in **Zero Trust → Integrations → Identity providers**. Otherwise you
   log in with your Cloudflare account.
3. In **Zero Trust → Access controls → Applications**, create one application of the type **Self-hosted and private**:

   | Setting | Value |
   |---|---|
   | Public hostnames | `agent.<your domain>`, `code.<your domain>`, `memory.<your domain>`, all three in this application |
   | Access policy | action **Allow**, include **Emails**: only your address |
   | Session Duration | 1 week; a longer one is riskier if the device is stolen |

4. Fill in `PUBLIC_DOMAIN`, `CF_ACCESS_TEAM` and `CF_ACCESS_AUD` in `.env`, and leave `TUNNEL_TOKEN` empty. The team name
   is in **Zero Trust → Settings**, the AUD tag is in **Additional settings** of the application.
5. Start the tunnel together with the rest of the stack:

   ```bash
   just run
   ```

   The first time it prints a link at the end: open it, sign in to Cloudflare and choose the same domain. The tunnel and its DNS
   records are then created automatically, the token is saved in `.env`, and the next runs do not ask again.

   If it fails because a DNS record already exists, delete that record in Cloudflare and run `just tunnel`: it repeats
   only this step and does not restart the stack.

   Do not use one domain for two stacks: they would share the tunnel, and requests would reach either of them.

**Check:** open `https://agent.<your domain>` in a private window. Cloudflare must ask you to log in, and OpenChamber opens after that.
If it does not, see `docker compose logs cloudflared`. Plain `docker compose up` and `down` skip the tunnel: add `--profile tunnel`.

To turn it off, clear `PUBLIC_DOMAIN` in `.env` and run `just run`: the tunnel container is removed. To change the domain, set
the new one, clear `TUNNEL_TOKEN` and run `just run`.

If a device is lost, [revoke its session](https://developers.cloudflare.com/cloudflare-one/access-controls/access-settings/session-management/) in Cloudflare.

### 6. GitLab CI on this machine (optional)

A GitLab runner takes CI jobs from your GitLab projects and runs them here, each in its own container. One runner serves any
number of groups: each group only needs its own token. Together they run at most eight jobs at a time.

Before turning it on, note that **a job is equal to root on this machine**. Jobs get its Docker to build images and start
containers, and through it they can read everything in this stack: projects, the SSH key, the Claude login. A merge request
runs its code before you review it, so connect only projects where you trust everyone who can push. The groups are not isolated
from each other here.

1. In GitLab, open your group, then **Build → Runners → Create group runner**. It will serve all projects of the group.

   | Setting | Value |
   |---|---|
   | Tags | `self-hosted` |
   | Run untagged jobs | off, so that a job comes here only if it asks for this tag |

   For a project outside a group, use **Settings → CI/CD → Runners → Create project runner** there with the same values.
2. GitLab shows a token that starts with `glrt-`. Add it to `.env` after any name you like, for example the name of the group. Skip
   the commands that GitLab suggests.

   ```bash
   GITLAB_RUNNER_TOKENS=my-group=glrt-xxx
   ```
3. Start the runner together with the rest of the stack:

   ```bash
   just run
   ```

**More groups.** A token works only for the group where it was created, so every group needs its own. Create a runner in the
other group as in step 1, add its token to the same line after a space, and run `just run`:

```bash
GITLAB_RUNNER_TOKENS=my-group=glrt-xxx other-group=glrt-yyy
```

**Check:** the runner is **Online** in the list of each group in GitLab. If it is not, see `docker compose logs gitlab-runner`.

A job runs here if it has the tag in `.gitlab-ci.yml`:

```yaml
test:
  tags: [self-hosted]
```

**Cleanup.** Jobs leave images, containers and build cache in the Docker of this machine, so the `docker-cleanup` service starts
together with the runner. Ten minutes after `just run` and then once a day it waits until no jobs run and deletes:

- containers that stopped more than a day ago, except those of Docker Compose;
- **all images that are more than a day old and have no container**, also those that have nothing to do with CI. Docker
  downloads them again when they are needed. An image that you built by hand and did not push is lost;
- the least recently used build cache above 20 GB. Cache that is also a part of an existing image stays: deleting it would
  not free any space.

Volumes are never deleted. The limits are in `docker-compose.yml`. To see what was deleted: `docker compose logs docker-cleanup`.

To disconnect a group, remove its token from the line and run `just run`. To turn the runner off, clear the whole line and run
`just run`: the containers of the runner and the cleanup are removed. Plain `docker compose up` and `down` skip the runner: add `--profile runner`.

## Tools of a project

The agents build and test a project with its own tools: compilers, linters, build systems. [mise](https://mise.jdx.dev) installs
them, each project gets its own versions, and nothing about a project is written in this repository.

**A project with `mise.toml`**: run this once in its folder, in the terminal of OpenChamber, or ask an agent to do it:

```bash
mise install
```

After that the tools work in every command of the agents and in new worktrees. When the project changes a version, mise
installs it at the first use.

**A project without `mise.toml`**: install its tools for all projects, the repository stays as it is. For example, Bazel:

```bash
mise use -g 'github:bazelbuild/bazelisk[rename_exe=bazel]'
```

This is Bazelisk, which takes the version of Bazel from `.bazelversion` of the project. Names of other tools are in the
[registry](https://mise.jdx.dev/registry.html), for example `mise use -g java@21`. If a project has `mise.toml`, its versions are used
there instead of these.

**System packages**, such as a C++ compiler, are not in mise. List them in `.env` and run `just run`:

```bash
APT_PACKAGES=build-essential unzip
```

**Check:** in the folder of the project, `mise ls --current` shows the tools without `(missing)`.

The agents have no Docker: it would give them root on this machine. Run tests that need it in CI.

## Day-to-day

To start the stack or apply any change in this repository or in `.env` (skills, agents, configs):

```bash
just run
```

Running agent sessions, terminals and CI jobs are interrupted; projects and data stay in the volumes.

To update OpenChamber, Claude Code, Antigravity CLI or mise, change its version in `services/openchamber/Dockerfile` and run
`just run`. The commit of the Antigravity Agent plugin is in the same file. The version of
backlog-mcp is in `services/backlog/Dockerfile`, the versions of the Cloudflare tunnel, the GitLab runner
and the Docker client for the cleanup are in `docker-compose.yml`.

**`docker compose down -v` deletes the volumes**, including the projects, tasks, the SSH key and the Claude and Google logins. Without `-v` they are kept.

## Good to know

- The first SSH connection to a host trusts its key without comparing fingerprints. If the key changes later, ssh refuses
  to connect.
- The agents can use the signing key, so a signature means that the commit was made in this stack, not that you reviewed it.
- The project restriction in VS Code applies to its window, it is not a sandbox: the terminal works as usual.
- `/proxy/<port>/` in VS Code opens only the servers started in its own terminal, not those started by an agent in
  OpenChamber: each container has its own `localhost`.
- Through Cloudflare, connect only browsers. MCP clients outside the stack cannot pass the login page: use the Tailscale address.
- The panels of OpenChamber extensions may stay empty at the Cloudflare address: their requests carry no Access login. The voice
  mode is built to work there.
- The service names and the tailnet name appear in public certificate logs. This does not give anyone access.
