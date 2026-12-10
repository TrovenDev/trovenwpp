ARG BASE_IMAGE=evoapicloud/evolution-api@sha256:b4a18ed5213d34a0845f841ba9afae1b67940457d021b42af863eae67dc2cfbd
FROM ${BASE_IMAGE}
ARG BASE_IMAGE
ARG ORIGINAL_SHA256=auto
COPY troven /opt/troven
RUN node /opt/troven/apply.cjs /evolution "${ORIGINAL_SHA256}" "${BASE_IMAGE}" && node --check /evolution/node_modules/baileys/lib/Socket/messages-recv.js
LABEL troven.patch="status-ack-v1" troven.evolution="2.4.0-rc2" troven.baileys="7.0.0-rc.9"
