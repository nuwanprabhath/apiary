# The Ubuntu 26.04 machine for `npm run test:autocontinue`: a real systemd as pid 1 (so a user
# timer is a real one, and `docker restart` is a reboot), `dev` lingering so its user manager starts
# at boot without a login, this checkout's arm64 .deb installed by apt, and a fake `claude`
# (tests/fixtures/fake-claude-chat.mjs) that records what it is sent. Built by
# tests/autocontinue/autoContinueBed.test.ts.
FROM ubuntu:26.04
LABEL apiary.test-bed=autocontinue
ENV DEBIAN_FRONTEND=noninteractive

RUN apt-get update && apt-get install -y --no-install-recommends \
    ca-certificates curl sudo procps git systemd systemd-sysv dbus dbus-user-session \
    xvfb xauth \
    libgtk-3-0 libnss3 libasound2t64 libxss1 libgbm1 libxtst6 libatk-bridge2.0-0 libdrm2 \
    libxkbcommon0 libcups2 libxcomposite1 libxdamage1 libxrandr2 libpango-1.0-0 libcairo2 \
    build-essential python3 make g++ pkg-config ruby ruby-dev \
 && gem install fpm --no-document \
 && rm -rf /var/lib/apt/lists/*

RUN curl -fsSL https://deb.nodesource.com/setup_22.x | bash - \
 && apt-get install -y --no-install-recommends nodejs \
 && rm -rf /var/lib/apt/lists/*

RUN (userdel -r ubuntu || true) && useradd -m -s /bin/bash -u 1000 dev \
 && mkdir -p /var/lib/systemd/linger && touch /var/lib/systemd/linger/dev

WORKDIR /app
COPY package.json package-lock.json ./
COPY scripts/fix-node-pty-permissions.mjs scripts/
RUN npm ci && node node_modules/electron/install.js
COPY . .

# electron-builder ships no fpm for arm64 Linux; the gem above is used instead.
ENV USE_SYSTEM_FPM=true
RUN npm run build \
 && npx electron-builder --config config/build/electron-builder.yml --linux deb --arm64 --publish never -c.directories.output=/tmp/debs \
 && apt-get update && apt-get install -y /tmp/debs/*.deb && rm -rf /var/lib/apt/lists/* /tmp/debs \
 && rm -rf /app/out /app/release

RUN install -m 755 /app/tests/autocontinue/docker/fake-claude /usr/local/bin/fake-claude \
 && install -m 755 /app/tests/autocontinue/docker/start-apiary.sh /usr/local/bin/start-apiary \
 && chmod a+r /app/tests/fixtures/fake-claude-chat.mjs

STOPSIGNAL SIGRTMIN+3
CMD ["/sbin/init"]
