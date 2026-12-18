/**
 * The shipped graph model (gnn-build-50.md §4g, §9 L4): `assets/models/health-gnn-50.pgw`, the one model file
 * .gitignore lets into the repo. Build 51 (file name kept): trained 2026-12-18 on 1,000,000 made-up people (Synthea),
 * no real person's data; 15 heads, weak parts switched off in the file (gate_heads.py; sha256 4f9e18d9…; doctor and clinic duplicate thresholds refit per kind).
 * metro.config.js lists 'pgw' as an asset type. A newer model copied to Documents/models/health-gnn-50.pgw wins
 * over this one.
 */
export const BUNDLED_MODEL: number | null = require('../../../assets/models/health-gnn-50.pgw');
