#!/bin/sh
# Run on the Ubuntu host. Read-only; does not print environment/secrets.
set -eu
container=evolution-evolutionapi-1fxwle-evolution-api-1
image_id=$(docker inspect --format '{{.Image}}' "$container")
printf 'Image ID: %s\n' "$image_id"
docker image inspect --format 'RepoDigests={{json .RepoDigests}} User={{json .Config.User}} Architecture={{.Architecture}} OS={{.Os}} Labels={{json .Config.Labels}}' "$image_id"
docker exec "$container" node -e 'const fs=require("fs"),c=require("crypto");for(const p of ["/evolution/package.json","/evolution/node_modules/baileys/package.json"]){const j=JSON.parse(fs.readFileSync(p));console.log(p,j.version)}const p="/evolution/node_modules/baileys/lib/Socket/messages-recv.js";console.log("ORIGINAL_SHA256="+c.createHash("sha256").update(fs.readFileSync(p)).digest("hex"));'
# Copy only code/license artifacts to a protected local collection directory.
# These are optional manual commands, deliberately not executed here:
# docker cp "$container":/evolution/node_modules/baileys/lib/Socket/messages-recv.js ./messages-recv.installed.js
# docker cp "$container":/evolution/LICENSE ./LICENSE.evolution.installed
# docker cp "$container":/evolution/node_modules/baileys/LICENSE ./LICENSE.baileys.installed
