FROM ghcr.io/openchamber/openchamber:2.12.0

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
