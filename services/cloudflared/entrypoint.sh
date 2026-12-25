#!/bin/sh
# Without arguments runs the tunnel. `setup`, called by every `just run`, creates the tunnel and its DNS records if needed.
set -eu

cert=$HOME/.cloudflared/cert.pem
credentials=$HOME/$PUBLIC_DOMAIN.json   # exists only after a complete setup

tunnel_id() {
    sed -n 's/.*"TunnelID":"\([^"]*\)".*/\1/p' "$1"
}

if [ "${1:-}" != setup ]; then
    if [ ! -s "$credentials" ]; then
        echo 'Waiting for the setup: run `just run` and open the link it prints'
        trap exit TERM   # otherwise Docker waits 10 seconds to stop the container
        until [ -s "$credentials" ]; do sleep 2; done
    fi
    exec cloudflared --config /etc/cloudflared/config.yml tunnel run --credentials-file "$credentials" "$(tunnel_id "$credentials")"
fi

[ -n "$PUBLIC_DOMAIN$CF_ACCESS_TEAM$CF_ACCESS_AUD" ] || exit 0   # the tunnel is not used
for name in PUBLIC_DOMAIN CF_ACCESS_TEAM CF_ACCESS_AUD; do
    eval "value=\$$name"
    if [ -z "$value" ]; then
        echo "The Cloudflare tunnel is off: $name is empty in .env" >&2
        exit 0
    fi
done
[ ! -s "$credentials" ] || exit 0

# The certificate can change the DNS records of the domain, so it is kept only during the setup
trap 'rm -f "$cert" "$credentials.new"' EXIT
trap 'exit 1' INT TERM
rm -f "$cert" "$credentials.new"

printf '\nSetting up the Cloudflare tunnel. Open the link below, sign in and choose the domain %s\n\n' "$PUBLIC_DOMAIN"
cloudflared tunnel login
# Use the tunnel left from an earlier installation, if there is one: the DNS records already point to it
tunnel=workbench-$PUBLIC_DOMAIN
cloudflared tunnel token --credentials-file "$credentials.new" "$tunnel" 2>/dev/null ||
    cloudflared tunnel create --credentials-file "$credentials.new" "$tunnel"
for service in agent code memory; do
    # Fails if the name is already used for something else, instead of replacing the record
    cloudflared tunnel route dns "$(tunnel_id "$credentials.new")" "$service.$PUBLIC_DOMAIN"
done
mv "$credentials.new" "$credentials"
printf '\nThe Cloudflare tunnel is ready: https://agent.%s\n' "$PUBLIC_DOMAIN"
