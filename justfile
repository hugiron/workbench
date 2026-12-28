# (Re)start the whole stack, apply config changes, remove containers of deleted services and print the SSH key
run: && key _runner tunnel
    docker compose up -d --build --force-recreate --remove-orphans

# The part of `just run` that starts the optional GitLab runner and the cleanup after it, or removes both if there are no tokens in .env
_runner:
    #!/usr/bin/env sh
    set -eu
    compose() { docker compose --profile runner "$@"; }

    tokens=$(sed -n 's/^GITLAB_RUNNER_TOKENS=//p' .env | tail -n 1 | tr -d "\"' \r")
    if [ -n "$tokens" ]; then
        compose up -d --force-recreate gitlab-runner docker-cleanup
    elif [ -n "$(compose ps -aq gitlab-runner docker-cleanup)" ]; then
        compose rm --stop --force gitlab-runner docker-cleanup
    fi

# Start the optional Cloudflare tunnel, or remove it if it is off in .env. Creates the tunnel the first time. Part of `just run`
tunnel:
    #!/usr/bin/env sh
    set -eu
    value() { sed -n "s/^$1=//p" .env | tail -n 1 | tr -d "\"' \r"; }
    compose() { docker compose --profile tunnel "$@"; }

    domain=$(value PUBLIC_DOMAIN) team=$(value CF_ACCESS_TEAM) aud=$(value CF_ACCESS_AUD)
    if [ -z "$domain" ] || [ -z "$team" ] || [ -z "$aud" ]; then
        if [ -n "$domain$team$aud" ]; then
            echo 'The Cloudflare tunnel is off: it needs PUBLIC_DOMAIN, CF_ACCESS_TEAM and CF_ACCESS_AUD in .env' >&2
        fi
        if [ -n "$(compose ps -aq cloudflared)" ]; then compose rm --stop --force cloudflared; fi
        exit
    fi

    if [ -z "$(value TUNNEL_TOKEN)" ]; then
        # The login certificate can change the DNS records of the domain, so it is kept only during the setup
        image=$(compose config --images cloudflared)
        volume=$(docker volume create)
        trap 'docker volume rm --force "$volume" >/dev/null; echo "The tunnel is not created, the rest of the stack works. To try again: just tunnel" >&2' EXIT
        trap 'exit 1' INT TERM
        cloudflared() { docker run --rm --init --user 0 --env HOME=/setup --volume "$volume:/setup" "$image" tunnel "$@"; }

        printf '\nSetting up the Cloudflare tunnel. Open the link below, sign in and choose the domain %s\n\n' "$domain"
        cloudflared login
        # Use the tunnel left from an earlier installation, if there is one: the DNS records already point to it
        name=workbench-$domain
        if ! token=$(cloudflared token "$name" 2>/dev/null); then
            cloudflared create "$name"
            token=$(cloudflared token "$name")
        fi
        for service in agent code memory; do
            # Fails if the name is already used for something else, instead of replacing the record
            cloudflared route dns "$name" "$service.$domain"
        done
        env=$(token=$token awk '
            /^TUNNEL_TOKEN=/ { print "TUNNEL_TOKEN=" ENVIRON["token"]; found = 1; next }
            { print }
            END { if (!found) print "TUNNEL_TOKEN=" ENVIRON["token"] }' .env)
        printf '%s\n' "$env" > .env
        trap - EXIT
        docker volume rm --force "$volume" >/dev/null
    fi
    compose up -d --force-recreate cloudflared
    echo "The Cloudflare tunnel is on: https://agent.$domain"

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
