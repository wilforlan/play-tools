#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stderr, exit, argv } = require("node:process");
const { prettyPrintDigestLevels } = require("./agent-play-merkle.js");
const { createOperationLog } = require("./operation-log.js");
const {
  MerkleTreeNode,
  buildAnchoredTree,
  serializeShape,
  prettyPrintMerkleTree,
} = require("./merkle-tree-node.js");

const DEFAULT_ROOT_FILE =
  "/Users/williamsisaac/Documents/agent-play/.root";
const PASSW_BASENAME = "agent-play-debug.passw";

const parseArgs = () => {
  let count = 2;
  let rootFile = DEFAULT_ROOT_FILE;
  let bufferFile = path.join(__dirname, "buffer.txt");
  let validateOnly = false;

  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--count" && argv[i + 1]) {
      count = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (a === "--root-file" && argv[i + 1]) {
      rootFile = argv[i + 1];
      i += 1;
    } else if (a === "--buffer" && argv[i + 1]) {
      bufferFile = argv[i + 1];
      i += 1;
    } else if (a === "--validate") {
      validateOnly = true;
    } else if (a === "--help" || a === "-h") {
      stderr.write(
        "Usage: create-merkle-tree.js [--count N] [--root-file PATH] [--buffer PATH] [--validate]\n",
      );
      exit(0);
    }
  }

  if (!Number.isFinite(count) || count < 0) {
    throw new Error("--count must be a non-negative integer");
  }

  return { count, rootFile, bufferFile, validateOnly };
};

const collectLeafRecords = (node, out) => {
  if (node.password !== null && node.password !== undefined) {
    out.push({ nodeId: node.id, password: node.password });
  }
  for (const c of node.children) {
    collectLeafRecords(c, out);
  }
};

const collectLeafNodeIdsInTreeOrder = (node) => {
  const out = [];
  collectLeafRecords(node, out);
  return out.map((r) => r.nodeId);
};

const formatPasswLine = (nodeId, password) =>
  `node-id:${nodeId}/passw:${password}`;

const writePasswFile = (passwPath, records) => {
  const body = records
    .map((r) => formatPasswLine(r.nodeId, r.password))
    .join("\n");
  fs.writeFileSync(passwPath, `${body}\n`, "utf8");
};

const main = () => {
  const { count, rootFile, bufferFile, validateOnly } = parseArgs();

  const log = createOperationLog({
    scriptDir: __dirname,
    fileNamePrefix: "create-merkle-tree",
    summary: validateOnly
      ? "Validate anchor: Merkle root v3 from buffer must equal anchor id in root file (RemotePlayWorld trust anchor)."
      : `Build anchored Merkle tree (${String(count)} leaves), write agent-play-debug.passw, print JSON shape on stdout; stderr shows tree debug.`,
  });
  const { err, note, flush } = log;

  const anchorId = fs.readFileSync(rootFile, "utf8").trim();
  if (anchorId.length === 0) {
    err(`${rootFile} is empty.\n`);
    flush();
    exit(1);
  }

  if (validateOnly) {
    if (!fs.existsSync(bufferFile)) {
      err(`Missing ${bufferFile}\n`);
      flush();
      exit(1);
    }
    const buf = fs.readFileSync(bufferFile);
    const node = new MerkleTreeNode({ id: anchorId, children: [] });
    const ok = node.validate({
      rootSecretBuffer: buf,
      expectedRootNodeId: anchorId,
    });
    err(
      ok
        ? "validate: root buffer matches anchor id.\n"
        : "validate: root buffer does NOT match anchor id.\n",
    );
    flush();
    exit(ok ? 0 : 1);
  }

  const tree = buildAnchoredTree(anchorId, count);
  const passwPath = path.join(__dirname, PASSW_BASENAME);
  const records = [];
  for (const c of tree.children) {
    collectLeafRecords(c, records);
  }
  writePasswFile(passwPath, records);

  const leafIds = collectLeafNodeIdsInTreeOrder(tree);
  err("\n--- Merkle tree (node graph) ---\n");
  err(`${prettyPrintMerkleTree(tree)}\n`);
  err("\n--- Flat merge ladder (same leaf order as passw file) ---\n");
  if (leafIds.length === 0) {
    err("(no leaves — subtree not built; merge ladder omitted.)\n\n");
  } else {
    err(`${prettyPrintDigestLevels(leafIds)}\n\n`);
  }

  const shape = serializeShape(tree);
  const json = JSON.stringify(shape, null, 2);
  process.stdout.write(`${json}\n`);
  note(`--- stdout (JSON tree shape, same as above) ---\n${json}\n`);
  err(`Wrote ${records.length} entries to ${passwPath}\n`);
  flush();
};

try {
  main();
} catch (err) {
  stderr.write(String(err?.stack ?? err));
  stderr.write("\n");
  exit(1);
}
