/**
 * The shipped graph model (gnn-build-50.md §4g, §9 L4): `assets/models/health-gnn-50.pgw`, the one model file
 * .gitignore lets into the repo. Trained 2026-12-16 on 1,000,000 made-up people (Synthea), no real person's data.
 * metro.config.js lists 'pgw' as an asset type. A newer model copied to Documents/models/health-gnn-50.pgw wins
 * over this one.
 */
export const BUNDLED_MODEL: number | null = require('../../../assets/models/health-gnn-50.pgw');
