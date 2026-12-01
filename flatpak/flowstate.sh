#!/bin/sh
# What Flatpak launches. zypak-wrapper starts the Electron binary with Chromium's
# sandbox redirected onto Flatpak's own, so the app keeps a sandbox instead of
# being run with --no-sandbox.
#
# ELECTRON_RUN_AS_NODE turns the binary into plain Node when it leaks in from a
# terminal; --ozone-platform-hint lets Electron pick Wayland when the session
# offers it and X11 otherwise.
unset ELECTRON_RUN_AS_NODE
exec zypak-wrapper /app/flowstate/flowstate-lyrics --ozone-platform-hint=auto "$@"
