#!/bin/sh
# Once a day deletes what CI jobs leave in the Docker of this machine: old stopped containers, unused images and extra build cache.
# Volumes are never deleted. The limits are in docker-compose.yml.
set -u

job_label=com.gitlab.gitlab-runner.managed=true
compose_label=com.docker.compose.project

# An image that a job has just pulled and not started yet looks unused, so wait until there are no jobs.
# Not forever: a job left after a restart of the runner may never end.
wait_for_jobs() {
    waited=0
    while [ "$waited" -lt "$MAX_WAIT_SECONDS" ] && [ -n "$(docker ps --quiet --filter "label=$job_label")" ]; do
        sleep 10
        waited=$((waited + 10))
    done
}

# Prints the containers that stopped long ago. `docker container prune` counts from the creation, so it would delete a container
# that worked for a month and stopped a minute ago. Containers of Compose are services that someone has turned off: they stay.
old_containers() {
    limit=$(date -u -d "@$(($(date +%s) - UNUSED_SECONDS))" +%Y-%m-%dT%H:%M:%S)
    docker ps --all --quiet --no-trunc --filter status=created --filter status=exited --filter status=dead |
        xargs -r docker inspect --type container --format \
            "{{if not (index .Config.Labels \"$compose_label\")}}{{if eq .State.Status \"created\"}}{{.Created}}{{else}}{{.State.FinishedAt}}{{end}} {{.Id}}{{end}}" |
        awk -v limit="$limit" 'NF == 2 && $1 < limit { print $2 }'
}

# Every step runs even if another one fails, for example because a container has just been deleted by someone else.
clean() {
    old_containers | xargs -r docker rm
    # Docker keeps the images of all containers, also of stopped ones.
    docker image prune --all --force --filter "until=${UNUSED_SECONDS}s"
    # Deletes what was not used for the longest time, until the rest fits.
    docker buildx prune --force --max-used-space "$BUILD_CACHE_SIZE"
}

while true; do
    # The first pause lets `just run` start the other services: their images may be unused for a moment.
    sleep "$FIRST_PAUSE_SECONDS"
    wait_for_jobs
    echo "Cleaning, $(date -u)"
    clean
    docker system df
    sleep "$((24 * 60 * 60 - FIRST_PAUSE_SECONDS))"
done
