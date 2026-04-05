"use strict";

const { createHash } = require("node:crypto");

const LEAF_DOMAIN = "wilforlan:player-chain:leaf\0";
const NODE_DOMAIN = "wilforlan:player-chain:node\0";

const digestLeaf = (payloadUtf8) =>
  createHash("sha256")
    .update(LEAF_DOMAIN + payloadUtf8, "utf8")
    .digest("hex");

const digestPair = (leftHex, rightHex) =>
  createHash("sha256")
    .update(NODE_DOMAIN + leftHex + rightHex, "utf8")
    .digest("hex");

const shortHex = (hex) =>
  hex.length <= 24 ? hex : `${hex.slice(0, 12)}…${hex.slice(-10)}`;

const computeMergeLevels = (leafDigestsHex) => {
  if (leafDigestsHex.length === 0) {
    return [[digestLeaf("")]];
  }
  const levels = [];
  let level = [...leafDigestsHex];
  levels.push(level);
  while (level.length > 1) {
    const next = [];
    for (let i = 0; i < level.length; i += 2) {
      const left = level[i];
      if (left === undefined) {
        break;
      }
      const right = level[i + 1] ?? left;
      next.push(digestPair(left, right));
    }
    level = next;
    levels.push(level);
  }
  return levels;
};

const buildMerkleRootHex = (leafDigestsHex) => {
  const levels = computeMergeLevels(leafDigestsHex);
  const last = levels[levels.length - 1];
  const root = last[0];
  if (root === undefined) {
    return digestLeaf("");
  }
  return root;
};

const prettyPrintDigestLevels = (leafDigestsHex) => {
  const lines = ["Binary merge levels (leaf indices left-to-right):"];
  const levels = computeMergeLevels(leafDigestsHex);
  levels.forEach((level, depth) => {
    const label = depth === 0 ? "leaves" : `depth ${String(depth)}`;
    lines.push(`  ${label} (${String(level.length)}):`);
    level.forEach((h, i) => {
      lines.push(`    [${String(i)}] ${shortHex(h)}`);
    });
  });
  const root = levels[levels.length - 1][0];
  if (root !== undefined) {
    lines.push(`  computed root: ${shortHex(root)}`);
  }
  return lines.join("\n");
};

module.exports = {
  LEAF_DOMAIN,
  NODE_DOMAIN,
  digestLeaf,
  digestPair,
  buildMerkleRootHex,
  computeMergeLevels,
  prettyPrintDigestLevels,
};
