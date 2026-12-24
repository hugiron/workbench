# Prepare what is missing and (re)start the whole stack
run:
    #!/usr/bin/env bash
    set -euo pipefail

    [ -f .env ] || cp .env.example .env
    missing=$(grep -oE '^[A-Z_]+' .env.example | while read -r name; do
        grep -qE "^$name=[\"']?[^\"'[:space:]]" .env || echo "  $name"
    done)
    if [ -n "$missing" ]; then
        printf 'Fill in these variables in .env, then run again:\n%s\n' "$missing" >&2
        exit 1
    fi

    mkdir -p .state/{openchamber,opencode,code-server,ssh,backlog} workspaces

    # On Linux the containers need directories owned by their own users
    own() {
        [ "$(stat -c %u "$2")" = "$1" ] || sudo chown $3 "$1:$1" "$2"
    }
    if [ "$(uname)" = Linux ]; then
        for dir in openchamber opencode code-server ssh; do own 1000 ".state/$dir" -R; done
        own 65532 .state/backlog -R
        own 1000 workspaces ""   # projects inside are left alone
    fi

    docker compose up -d --force-recreate
