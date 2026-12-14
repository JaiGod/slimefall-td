# 🤝 Contributing to Slimefall

Thanks for helping! 💚

1. Fork & clone, then `npm run dev` (no install needed for the web game).
2. Make your change. Content lives in `www/src/data/`, the engine in `www/src/game/`.
3. Run `npm test` (bot games, siege drill, data and release checks). It must pass, and `npm run sim` shouldn't swing wildly.
4. Open a PR, with a screenshot or GIF if it's visual 📸.

**Style:** small modules, comments that explain *why*, no new runtime dependencies and nothing loaded from a network, keep it fast on low-end phones.
**Models:** every shape needs a purpose a designer could explain; build them with the kit in `tools/blender/` ([docs/ASSETS.md](docs/ASSETS.md)).
**Originality:** all art, names and mechanics must be original. Don't copy assets from other games. Music must be CC0 or CC-BY with its source page recorded in `CREDITS.md`.
