# (Re)start the whole stack, apply config changes, remove containers of deleted services and print the SSH key
run: && key _tunnel
    docker compose up -d --build --force-recreate --remove-orphans

# Create the optional Cloudflare tunnel; does nothing if it is turned off or already created
_tunnel:
    @docker compose --progress quiet run --rm cloudflared setup

# Print the public SSH key of the stack; on the first start it takes a moment to appear
key:
    #!/usr/bin/env sh
    if key=$(docker compose exec -T openchamber timeout 30 sh -c 'until [ -s ~/.ssh/id_ed25519.pub ]; do sleep 1; done; cat ~/.ssh/id_ed25519.pub'); then
        printf '\n%s\n%s\n\n%s\n' \
            'Add this SSH key to your Git host account (skip if already added).' \
            'GitHub: https://github.com/settings/keys, add it twice: as an Authentication Key and as a Signing Key.' \
            "$key"
    else
        echo 'The stack is started, but its SSH key is not ready. See: docker compose logs openchamber' >&2
    fi
