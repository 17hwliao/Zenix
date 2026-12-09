# Zenbot assets

Initially imported on 2026-11-27 from commit 32031a07a7e7aaa850f6248a17d41ea6b3140a7d and accepted local character assets.

Updated from the user-owned local codex-pet assets on 2026-12-07 (reference commit 786ee1e). Source master art stays in that project. The import includes 19 rig parts, 19 expressions and seven color schemes; `_build/` is excluded.

`renderer.js` remains Zenix's Canvas 2D integration. Seated transition formulas (hips settling, folded hands and sit_full blending) are adapted from `src/renderer/characters/zenbot-rig-motions.js` and `figures/zenbot-rig.js`; rendering uses the calibrated sit_full box with a seated expression overlay. Only the 15 supported actions are exposed in Zenix. The source's declarative legacy motion entries are filtered from the imported manifest/spec.

The source kit's Coopanion AGPL-3.0-or-later NOTICE and complete LICENSE are preserved in `kit/NOTICE.md` and `kit/LICENSE`. No original kit runtime or application backend is imported.
