#!/bin/sh
# Without arguments runs the tunnel; `setup` (just tunnel) creates it and its DNS records, and can be repeated.
set -eu

cert=$HOME/.cloudflared/cert.pem
credentials=$HOME/tunnel.json

for name in PUBLIC_DOMAIN CF_ACCESS_TEAM CF_ACCESS_AUD; do
    eval "value=\$$name"
    if [ -z "$value" ]; then
        echo "$name is empty in .env, see \"Access without Tailscale\" in README.md" >&2
        exit 1
    fi
done

tunnel_id() {
    sed -n 's/.*"TunnelID":"\([^"]*\)".*/\1/p' "$credentials"
}

if [ "${1:-}" = setup ]; then
    # The certificate can change the DNS records of the domain, so it is kept only during the setup
    trap 'rm -f "$cert"' EXIT
    trap 'exit 1' INT TERM
    rm -f "$cert"

    printf '\nOpen the link below, sign in to Cloudflare and choose the domain %s\n\n' "$PUBLIC_DOMAIN"
    cloudflared tunnel login
    if [ ! -s "$credentials" ]; then
        cloudflared tunnel create --credentials-file "$credentials" "workbench-$PUBLIC_DOMAIN"
    fi
    for service in agent code memory; do
        # Fails if the name is already used for something else, instead of replacing the record
        cloudflared tunnel route dns "$(tunnel_id)" "$service.$PUBLIC_DOMAIN"
    done
    printf '\nThe tunnel is ready. Start it with: just run\n'
    exit
fi

if [ ! -s "$credentials" ]; then
    echo 'The tunnel is not created yet, run: just tunnel' >&2
    exit 1
fi
exec cloudflared --config /etc/cloudflared/config.yml tunnel run --credentials-file "$credentials" "$(tunnel_id)"
