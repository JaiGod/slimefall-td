# Security policy

Slimefall TD is a free, offline-first game: a static web app (GitHub Pages), an Electron desktop app and a
Capacitor Android/iOS app. It has no accounts, no servers and no payments. Your progress stays on your device.

## Supported versions

Only the latest release (and the live site) gets security fixes.

## Reporting a vulnerability

Please report it **privately** via GitHub: **Security → Report a vulnerability** on
<https://github.com/JaiGod/slimefall-td/security/advisories/new>. Don't open a public issue for it.

Include what you found, how to reproduce it (a save code, challenge link, file or steps), what it lets an attacker
do, and the platform and version (shown at the bottom of the title screen).

You'll get a reply within 7 days. Confirmed issues are fixed in the next release, and you'll be credited in the
changelog unless you'd rather not be.

In scope: anything that runs code or changes the game for a player who didn't choose it (through a link, save code,
challenge code, an online-play peer, the desktop app or the mobile app), and problems in the build or release
pipeline. Out of scope: cheating in your own offline game (editing your own save is allowed), and denial of service
against GitHub Pages itself.

The threat model, and what is protected and how, are in [docs/SECURITY.md](docs/SECURITY.md).
