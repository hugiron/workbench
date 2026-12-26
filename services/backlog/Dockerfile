FROM ghcr.io/mosquito/backlog-mcp:0.43.1

# The web interface sends its requests without cookies, so the Cloudflare Access login does not reach Cloudflare: it redirects
# them to its login page, and the interface shows a login form of its own. Allow cookies for its own address.
# The build fails if a new version changes this line: check whether the fix is still needed.
RUN set -eu; \
    file=$(find /app/.venv/lib -path '*/backlog_mcp/static/mcp.js'); \
    grep -q 'credentials: "omit"' "$file" || { echo 'mcp.js has changed, see the comment in services/backlog/Dockerfile' >&2; exit 1; }; \
    sed -i 's/credentials: "omit"/credentials: "same-origin"/' "$file"
