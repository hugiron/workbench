FROM ghcr.io/openchamber/openchamber:2.12.0 AS openchamber

# The extensions of this repository
FROM openchamber AS extensions
WORKDIR /tmp/extensions
COPY --chown=openchamber extensions .
RUN set -e; for extension in */; do \
    (cd "$extension" && bun install --frozen-lockfile --ignore-scripts && bun run build && rm -rf node_modules src test); \
  done

# Antigravity CLI (agy), used by the Antigravity Agent plugin. To update, take the URLs of the new version from
# https://antigravity-cli-auto-updater-974169037036.us-central1.run.app/manifests/linux_amd64.json (and linux_arm64.json)
# and the SHA-256 of both archives.
FROM openchamber AS agy-amd64
ADD --checksum=sha256:308f1921e3148e6bd0a3414c033b2e131eca530016c633bb3a0283c7c2d5130b --chown=openchamber \
  https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.5-6320729260687360/linux-x64/cli_linux_x64.tar.gz /tmp/agy.tar.gz
FROM openchamber AS agy-arm64
ADD --checksum=sha256:d6e8f61839a3a4a6fa9e81c2c2621dca02949173f1fa6bc5676f89b8b65abd77 --chown=openchamber \
  https://storage.googleapis.com/antigravity-public/antigravity-cli/1.6.5-6320729260687360/linux-arm/cli_linux_arm64.tar.gz /tmp/agy.tar.gz
FROM agy-${TARGETARCH} AS agy
RUN tar -xzf /tmp/agy.tar.gz -C /tmp antigravity

# The Antigravity Agent plugin, pinned to a commit: it is third-party code. OpenCode cannot install it from the
# `git+https` address in its README, so it is built into the image.
FROM openchamber AS agy-agent
ADD --chown=openchamber https://github.com/NeuralNomadsAI/opencode-agy-agent.git#11eeb7ffa70cf9b70d4c9b6933143f661fc5970f /tmp/agy-agent
RUN cd /tmp/agy-agent && npm ci --omit=dev --ignore-scripts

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

# System packages that the projects need, from .env: mise cannot install them.
ARG APT_PACKAGES
RUN if [ -n "$APT_PACKAGES" ]; then \
    apt-get update && apt-get install -y --no-install-recommends $APT_PACKAGES && rm -rf /var/lib/apt/lists/*; \
  fi

# mise installs the tools of every project in the versions that the project asks for, see "Tools of a project" in README.md.
# Its commands (shims) choose the version by the current folder and fall back to the system one. The projects are trusted:
# the agents run their code anyway.
COPY --from=jdxcode/mise:2026.12.22 /usr/local/bin/mise /usr/local/bin/mise
ENV MISE_TRUSTED_CONFIG_PATHS=/home/openchamber/workspaces:/home/openchamber/.local/share/opencode/worktree
ENV PATH=/home/openchamber/.local/share/mise/shims:$PATH
# Login shells set PATH from scratch.
RUN echo 'PATH="$HOME/.local/share/mise/shims:$PATH"' > /etc/profile.d/mise.sh
USER openchamber
# A new volume takes the owner of this folder.
RUN mkdir -p /home/openchamber/.cache

# agy belongs to root, so it cannot update itself. `agy --version` fails the build if the binary does not run.
COPY --from=agy /tmp/antigravity /usr/local/bin/agy
COPY --chmod=755 agy-login.mjs /usr/local/bin/agy-login
# The new volume for the agy sign-in takes its owner from this folder
RUN mkdir /home/openchamber/.gemini && agy --version

COPY --from=agy-agent /tmp/agy-agent /opt/workbench/plugins/agy-agent

# The setup waits in the background until OpenChamber answers. The original entrypoint stays the main process.
COPY --from=extensions /tmp/extensions /opt/workbench/extensions
COPY setup-extensions.mjs /opt/workbench/setup-extensions.mjs
ENTRYPOINT ["sh", "-c", "node /opt/workbench/setup-extensions.mjs /opt/workbench/extensions & exec sh /home/openchamber/openchamber-entrypoint.sh \"$@\"", "sh"]
