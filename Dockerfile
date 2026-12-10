ARG BASE_IMAGE
FROM ${BASE_IMAGE}
ARG BASE_IMAGE
ARG ORIGINAL_SHA256
COPY troven /opt/troven
RUN node /opt/troven/apply.cjs /evolution "${ORIGINAL_SHA256}" "${BASE_IMAGE}" && node --check /evolution/node_modules/baileys/lib/Socket/messages-recv.js
LABEL troven.patch="status-ack-v1" troven.evolution="2.4.0-rc2" troven.baileys="7.0.0-rc.9"
