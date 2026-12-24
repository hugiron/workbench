# (Re)start the whole stack, apply config changes and remove containers of deleted services
run:
    docker compose up -d --build --force-recreate --remove-orphans
