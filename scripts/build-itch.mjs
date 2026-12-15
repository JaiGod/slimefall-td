#!/usr/bin/env node
/**
 * build-itch.mjs — packs www/ into dist/slimefall-td-itch.zip for an itch.io HTML5 upload.
 * index.html sits at the zip root; every path in the game is relative, so it runs from itch's iframe as-is.
 * The service worker is skipped on itch's hosts (see main.js): itch serves each upload from its own URL.
 */
import { execFileSync } from 'node:child_process';
import { mkdirSync, rmSync, existsSync, statSync } from 'node:fs';
import { resolve } from 'node:path';
const root = resolve(import.meta.dirname, '..'), out = resolve(root, 'dist/slimefall-td-itch.zip');
mkdirSync(resolve(root, 'dist'), { recursive: true });
if (existsSync(out)) rmSync(out);
execFileSync('zip', ['-r', '-q', '-9', out, '.', '-x', '*.DS_Store', '-x', '*/.gitkeep'], { cwd: resolve(root, 'www'), stdio: 'inherit' });
console.log(`Wrote ${out} (${(statSync(out).size / 1048576).toFixed(1)} MB). Upload it on itch.io as an HTML game ("This file will be played in the browser").`);
