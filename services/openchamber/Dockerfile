FROM ghcr.io/openchamber/openchamber:2.12.0

# `claude --version` fails the build if the native binary was not installed.
RUN npm install -g --allow-scripts=@anthropic-ai/claude-code @anthropic-ai/claude-code@2.1.358 \
  && claude --version
