# The official image has no shell, and entrypoint.sh needs one
FROM cloudflare/cloudflared:2026.12.2 AS cloudflared

FROM alpine:3
COPY --from=cloudflared /usr/local/bin/cloudflared /usr/local/bin/cloudflared
COPY --chmod=755 entrypoint.sh /usr/local/bin/entrypoint.sh
ENV NO_AUTOUPDATE=true
ENTRYPOINT ["entrypoint.sh"]
