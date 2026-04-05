"use strict";

const crypto = require("node:crypto");
const { deriveMerkleRootV3Hex } = require("./merkle-root-v3.js");
const { digestLeaf, digestPair } = require("./agent-play-merkle.js");

class MerkleTreeNode {
  constructor(options) {
    const { id, children = [], password = null } = options;
    if (typeof id !== "string" || id.length === 0) {
      throw new Error("id required");
    }
    this.id = id;
    this.children = children;
    this.password = password;
  }

  validate(options) {
    const { rootSecretBuffer, expectedRootNodeId } = options;
    if (!Buffer.isBuffer(rootSecretBuffer)) {
      return false;
    }
    if (rootSecretBuffer.length === 0) {
      return false;
    }
    if (
      typeof expectedRootNodeId !== "string" ||
      expectedRootNodeId.length === 0
    ) {
      return false;
    }
    const derivedRootHex = deriveMerkleRootV3Hex(rootSecretBuffer);
    return derivedRootHex === expectedRootNodeId;
  }
}

const generatePassword = () => crypto.randomBytes(24).toString("hex");

const buildAgentLeafNodeId = (rootNodeId, index, password) => {
  const payload = `${rootNodeId}:${String(index)}:${password}`;
  return digestLeaf(payload);
};

const buildLeafNodes = (rootNodeId, count) => {
  const nodes = [];
  for (let i = 0; i < count; i += 1) {
    const password = generatePassword();
    const id = buildAgentLeafNodeId(rootNodeId, i, password);
    nodes.push(
      new MerkleTreeNode({
        id,
        children: [],
        password,
      }),
    );
  }
  return nodes;
};

const mergeLevelIntoParents = (level) => {
  const next = [];
  for (let i = 0; i < level.length; i += 2) {
    const left = level[i];
    if (left === undefined) {
      break;
    }
    const right = level[i + 1] ?? left;
    const parentId = digestPair(left.id, right.id);
    next.push(
      new MerkleTreeNode({
        id: parentId,
        children: [left, right],
        password: null,
      }),
    );
  }
  return next;
};

const buildBinaryMerkleSubtreeFromLeaves = (leafNodes) => {
  if (leafNodes.length === 0) {
    return null;
  }
  let level = leafNodes.map(
    (n) =>
      new MerkleTreeNode({
        id: n.id,
        children: [...n.children],
        password: n.password,
      }),
  );

  while (level.length > 1) {
    level = mergeLevelIntoParents(level);
  }
  return level[0] ?? null;
};

const buildAnchoredTree = (anchorRootId, leafCount) => {
  const anchorId = anchorRootId.trim();
  if (anchorId.length === 0) {
    throw new Error("anchor root id is empty");
  }
  const leaves = buildLeafNodes(anchorId, leafCount);
  const subtree = buildBinaryMerkleSubtreeFromLeaves(leaves);
  const children = subtree === null ? [] : [subtree];
  return new MerkleTreeNode({
    id: anchorId,
    children,
    password: null,
  });
};

const serializeShape = (node) => ({
  id: node.id,
  children: node.children.map((c) => serializeShape(c)),
});

const shortHex = (hex) =>
  hex.length <= 24 ? hex : `${hex.slice(0, 12)}…${hex.slice(-10)}`;

const formatMerkleNodeLine = (node) => {
  const isLeaf =
    node.password !== null && node.password !== undefined;
  const tag = isLeaf ? " (leaf)" : "";
  const empty =
    !isLeaf && node.children.length === 0 ? " (no children)" : "";
  return `${shortHex(node.id)}${tag}${empty}`;
};

const prettyPrintMerkleTree = (node) => {
  const lines = [];

  const walk = (n, prefix, isLast, isRoot) => {
    if (isRoot) {
      lines.push(formatMerkleNodeLine(n));
    } else {
      const branch = isLast ? "└── " : "├── ";
      lines.push(`${prefix}${branch}${formatMerkleNodeLine(n)}`);
    }
    const childPrefix = isRoot
      ? ""
      : `${prefix}${isLast ? "    " : "│   "}`;
    const { children } = n;
    for (let i = 0; i < children.length; i += 1) {
      walk(children[i], childPrefix, i === children.length - 1, false);
    }
  };

  walk(node, "", true, true);
  return lines.join("\n");
};

module.exports = {
  MerkleTreeNode,
  buildAgentLeafNodeId,
  buildLeafNodes,
  buildBinaryMerkleSubtreeFromLeaves,
  buildAnchoredTree,
  serializeShape,
  prettyPrintMerkleTree,
};
