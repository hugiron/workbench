#!/bin/sh
# Starts one GitLab runner for all groups and projects listed in GITLAB_RUNNER_TOKENS as `name=token name=token`.
# They share the limit of jobs. Every token gets its own [[runners]] section and its own cache.
set -eu
umask 077
config=/etc/gitlab-runner/config.toml

cat > "$config.new" <<TOML
concurrent = 8   # jobs at the same time, from all groups together
TOML

for entry in $GITLAB_RUNNER_TOKENS; do
    name=${entry%%=*} token=${entry#*=}
    if [ -z "$name" ] || [ -z "$token" ] || [ "$name" = "$entry" ]; then
        echo 'GITLAB_RUNNER_TOKENS in .env must look like this: my-group=glrt-xxx other-group=glrt-yyy' >&2
        exit 1
    fi
    # Jobs get the Docker of this machine, because some of them build images and start containers. It makes them equal to root here.
    # The volume of /cache has a name, so all jobs of the group share it. Without a name, each of the parallel jobs would have its own.
    cat >> "$config.new" <<TOML

[[runners]]
  name = "$name"
  url = "https://gitlab.com"
  token = "$token"
  request_concurrency = 8   # ask GitLab for the next jobs while others run
  executor = "docker"
  [runners.docker]
    image = "alpine"   # for jobs that do not name an image
    volumes = ["/var/run/docker.sock:/var/run/docker.sock", "gitlab-runner-cache-$name:/cache"]
TOML
done

mv "$config.new" "$config"
exec gitlab-runner run
