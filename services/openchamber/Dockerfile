FROM ghcr.io/openchamber/openchamber:2.12.0 AS openchamber

# The extensions of this repository
FROM openchamber AS extensions
WORKDIR /tmp/extensions
COPY --chown=openchamber extensions .
RUN set -e; for extension in */; do \
    (cd "$extension" && bun install --frozen-lockfile --ignore-scripts && bun run build && rm -rf node_modules src test); \
  done

FROM openchamber

# `claude --version` fails the build if the native binary was not installed.
RUN npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code@2.1.358 \
  && claude --version

# Trust a new Git host on the first connection. OpenChamber runs ssh with `-F none -o StrictHostKeyChecking=yes`, which
# rejects unknown hosts and ignores ssh_config. ssh uses the first value of an option, so the wrapper puts its own first.
# A changed key of a known host is still rejected.
USER root
RUN printf '%s\n' '#!/bin/sh' 'exec /usr/bin/ssh -o StrictHostKeyChecking=accept-new "$@"' > /usr/local/bin/ssh \
  && chmod 755 /usr/local/bin/ssh
USER openchamber

# The setup waits in the background until OpenChamber answers. The original entrypoint stays the main process.
COPY --from=extensions /tmp/extensions /opt/workbench/extensions
COPY setup-extensions.mjs /opt/workbench/setup-extensions.mjs
ENTRYPOINT ["sh", "-c", "node /opt/workbench/setup-extensions.mjs /opt/workbench/extensions & exec sh /home/openchamber/openchamber-entrypoint.sh \"$@\"", "sh"]
