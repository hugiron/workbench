# workbench

Remote development stack: OpenChamber (a web UI for OpenCode agents) + Graphiti memory (on Neo4j) + the backlog-mcp task tracker + LiteLLM Proxy, the single gateway to LLM models (Nebius Token Factory).
From the outside, everything is reachable only through Tailscale.

| Service | Where to open | Who uses it |
|---|---|---|
| OpenChamber | `http://agents:3000` from the tailnet | you |
| backlog (UI) | `http://agents:3009` from the tailnet | you |
| backlog (MCP) | `http://localhost:3009/mcp` | OpenCode agents |
| Graphiti (MCP) | `http://graphiti:8000/mcp/` | OpenCode agents, not visible in the tailnet |
| LiteLLM | `http://litellm:4000` | OpenCode and Graphiti, not visible in the tailnet |
| Neo4j | `bolt://neo4j:7687` | Graphiti only, not visible in the tailnet |

OpenChamber and backlog have no authentication: access is restricted by the tailnet and its ACL (step 1).

## Layout

```
docker-compose.yml
.env.example                 → copy to .env (secrets, not in git)
config/opencode/             → ~/.config/opencode in the container: opencode.jsonc, skills/, agents/, commands/ (in git)
config/litellm/config.yaml   → models available to OpenCode and Graphiti (in git)
state/                       → service data (not in git), created on first start
workspaces/                  → repositories the agents work with (not in git)
backups/                     → dumps (not in git), see "Backup and migration"
```

## Installation

### 1. Tailscale (once, in the admin console at https://login.tailscale.com/admin)

1. **DNS** → enable **MagicDNS** so that the node opens by the name `agents`.
2. **Access controls** → create a tag and allow access to the node only for yourself:

   ```jsonc
   "tagOwners": { "tag:agents": ["autogroup:admin"] },
   "grants": [
     // replace you@example.com with your Tailscale login
     { "src": ["you@example.com"], "dst": ["tag:agents"], "ip": ["tcp:3000", "tcp:3009"] }
   ]
   ```

   If the policy still has the default "allow all" rule, the node will be visible to the whole tailnet.
3. **Settings → Keys → Generate auth key**: one-off (not reusable), with the `tag:agents` tag.
   The key is needed only for the first login: after that the node relies on `state/tailscale`.

### 2. Docker

Docker with Compose v2+ is required (OrbStack or Docker Desktop on macOS, Docker Engine on Linux).

```bash
docker compose version
```

### 3. Configuration (on the machine that will run the stack)

From the project root:

```bash
cp .env.example .env
```

Fill in `.env`:

| Variable | What it is |
|---|---|
| `TS_AUTHKEY` | the key from step 1.3 |
| `BACKLOG_USER` | your name in backlog (Latin letters, no spaces or `:`) |
| `NEO4J_PASSWORD` | any password of at least 8 characters: `openssl rand -base64 24` |
| `NEBIUS_API_KEY` | API key from [Nebius Token Factory](https://tokenfactory.nebius.com); only LiteLLM sees it |
| `LITELLM_MASTER_KEY` | the key OpenCode and Graphiti use to access LiteLLM; must start with `sk-`: `echo "sk-$(openssl rand -hex 32)"` |
| `GRAPHITI_LLM_MODEL` | the model for fact extraction, a name from `config/litellm/config.yaml`; a cheap and fast one is enough |
| `GRAPHITI_EMBEDDING_MODEL`, `GRAPHITI_EMBEDDING_DIMENSIONS` | the embedding model (also from `config/litellm/config.yaml`) and the vector size to store. **Choose once**: changing the model breaks search over the memory already stored |

The Graphiti models are already filled in. If you pick an LLM that does not support structured output (`json_schema`), add this to `environment` of the `graphiti` service:
`LLM__STRUCTURED_OUTPUT_MODE: json_object`.

**Linux only**: create the directories with the right owners in advance, otherwise Docker will create them as root.
Not needed on macOS.

```bash
mkdir -p state/openchamber state/opencode state/backlog workspaces
sudo chown -R 1000:1000 state/openchamber state/opencode workspaces
sudo chown -R 65532:65532 state/backlog
```

### 4. Start

```bash
docker compose up -d
```

Neo4j takes 20–30 seconds to start, and Graphiti waits for it. Check that everything is running:

```bash
docker compose ps
```

The `agents` node with the `tag:agents` tag should appear under **Machines** in the Tailscale admin console.

### 5. First login (from any device in the tailnet)

1. Open `http://agents:3000` — OpenChamber.
2. Pick a model of the `litellm` provider. OpenCode gets the list from LiteLLM, no key needs to be entered.
3. Open `http://agents:3009` — backlog — and create the first project.

### 6. Checking the models

Ask Nebius for an answer through LiteLLM:

```bash
docker compose exec -T litellm python3 - <<'PY'
import json, os, urllib.request

def call(path, body):
    request = urllib.request.Request(
        "http://localhost:4000/v1/" + path,
        json.dumps(body).encode(),
        {"Authorization": "Bearer " + os.environ["LITELLM_MASTER_KEY"], "Content-Type": "application/json"},
    )
    return json.load(urllib.request.urlopen(request))

chat = call("chat/completions", {"model": "zai-org/GLM-5.3-Flash", "messages": [{"role": "user", "content": "Say hi"}]})
print(chat["choices"][0]["message"]["content"])
print(len(call("embeddings", {"model": "Qwen/Qwen3-Embedding-8B", "input": "hi"})["data"][0]["embedding"]))
PY
```

It should print a greeting and the embedding size (not less than `GRAPHITI_EMBEDDING_DIMENSIONS`).

### 7. Checking MCP

Open a session in OpenChamber and ask the agent to:

- "call `whoami` in backlog" — it should return your `BACKLOG_USER` and the computer `agents`;
- "remember in graphiti that this stack was deployed today", and then "find in graphiti when the stack was deployed".
  The fact does not show up in search right away: Graphiti processes it through the LLM in the background.

If something does not respond:

```bash
docker compose logs graphiti
```

```bash
docker compose logs litellm
```

```bash
docker compose logs backlog
```

## Day-to-day

**Change `.env`** (keys, Graphiti models, etc.) — after editing:

```bash
docker compose up -d
```

Compose recreates only the services whose settings have changed.

**Add OpenCode skills, agents, commands** — put the files in `skills/`, `agents/`, `commands/` under `config/opencode/`
and restart OpenChamber:

```bash
docker compose restart openchamber
```

**Add or replace a model** — edit `config/litellm/config.yaml` and restart LiteLLM:

```bash
docker compose restart litellm
```

OpenCode refreshes its model list every 10 minutes; restart `openchamber` to see the change right away.
Nebius retires models from time to time, see the deprecation notices in the
[Token Factory docs](https://docs.tokenfactory.nebius.com).

**Update the images** (for LiteLLM, change the version in `docker-compose.yml` first):

```bash
docker compose pull && docker compose up -d
```

**Stop:**

```bash
docker compose down
```

The data stays in `state/`.

## Backup and migration

Repositories and logs are not backed up. What to back up:

| What | Where from |
|---|---|
| OpenCode config (skills, agents, MCP) | `config/opencode/` — already in git |
| LiteLLM models | `config/litellm/` — already in git |
| secrets | `.env` — separately, encrypted |
| OpenChamber settings | `state/openchamber/settings.json`, `state/openchamber/preferences.json` |
| keys of extra providers, if you connected any in the UI | `state/opencode/auth.json` |
| the Tailscale node (to avoid logging in again) | `state/tailscale/` — optional |
| Graphiti memory | a Neo4j dump (the database must be stopped, see below) |
| backlog tasks | a backlog dump (see below) |

Dumps go to `backups/` (in `.gitignore`):

```bash
mkdir -p backups
```

Backlog dump (the server can keep running):

```bash
docker compose exec -T backlog backlog --database /data/backlog.sqlite3 mcp db dump > backups/backlog.jsonl
```

Neo4j dump:

```bash
docker compose stop graphiti neo4j
docker compose run --rm --no-deps -v "$PWD/backups:/backups" neo4j neo4j-admin database dump neo4j --to-path=/backups
docker compose start neo4j graphiti
```

To restore on a new machine: follow installation steps 2–3, put the files from the table back in place,
load the dumps (`mcp db restore -i ...` for backlog, `neo4j-admin database load` for Neo4j), then run `docker compose up -d`.

## Known limitations

- The OpenChamber SSH key (`~/.ssh` in the container) is not persisted and is regenerated when the container is recreated.
  If the agents need git over SSH, add the line `- ./state/ssh:/home/openchamber/.ssh` to `openchamber.volumes`.
- Without HTTPS the browser may restrict some OpenChamber features (installing as an app, microphone).
  `tailscale serve` fixes this.
- LiteLLM runs without a database: no admin UI, no spend tracking, one shared key for OpenCode and Graphiti.
- Most images are not pinned to versions (`latest`); LiteLLM is. Once everything works, pin the tags.
