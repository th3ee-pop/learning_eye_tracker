#!/usr/bin/env bash
# Fetch the BlazeGaze TF.js weights required by webeyetrack.
#
# Why this script exists: webeyetrack@0.0.2 does NOT ship its model weights in
# the npm tarball, and BlazeGaze loads them from the hard-coded absolute path
# "/web/model.json". So the weights must sit at public/web/ for the dev server
# to serve them at that URL. See docs/DEPENDENCY_AUDIT.md.
#
# Weights are gitignored (binary, ~625 KB) — every clone runs this once.
set -euo pipefail

REPO_RAW="https://raw.githubusercontent.com/RedForestAi/WebEyeTrack"
REF="main"
SRC_DIR="js/examples/minimal-example/public/web"
DEST="public/web"

mkdir -p "$DEST"

for f in model.json group1-shard1of1.bin; do
  echo "==> $DEST/$f"
  curl -fsSL "$REPO_RAW/$REF/$SRC_DIR/$f" -o "$DEST/$f"
done

echo
echo "Fetched:"
ls -lh "$DEST"
echo
echo "NOTE: the MediaPipe face_landmarker.task and the vision WASM bundle are"
echo "still loaded from storage.googleapis.com at runtime by webeyetrack's own"
echo "bundle. Self-hosting those requires patching the dependency — tracked as"
echo "an open item in docs/DEPENDENCY_AUDIT.md. Phase 0 needs network access."
