FROM ubuntu:26.04
LABEL apiary-autostart-test=1
ENV DEBIAN_FRONTEND=noninteractive
RUN apt-get update \
 && apt-get install -y --no-install-recommends xvfb dex desktop-file-utils dbus-x11 ca-certificates \
 && rm -rf /var/lib/apt/lists/*
RUN useradd -m -s /bin/bash tester
COPY apiary.deb /tmp/apiary.deb
RUN apt-get update && apt-get install -y /tmp/apiary.deb && rm -rf /var/lib/apt/lists/* /tmp/apiary.deb
