#!/usr/bin/env node
"use strict";

const fs = require("node:fs");
const path = require("node:path");
const { stderr, exit, argv } = require("node:process");
const { deriveMerkleRootV3Hex } = require("./merkle-root-v3.js");
const { digestLeaf } = require("./agent-play-merkle.js");
const { createOperationLog } = require("./operation-log.js");

const DEFAULT_BUFFER = path.join(__dirname, "buffer.txt");

const normalizeHexId = (value) => value.trim().toLowerCase();

const readAnchorFromFile = (filePath) => {
  const raw = fs.readFileSync(filePath, "utf8").trim();
  if (raw.length === 0) {
    throw new Error("anchor file is empty");
  }
  return raw;
};

const parseArgs = () => {
  let nodeId = "";
  let nodeIdFile = "";
  let bufferFile = DEFAULT_BUFFER;
  let leafMode = false;
  let anchorId = "";
  let anchorFile = "";
  let index = -1;
  let password = "";

  for (let i = 2; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === "--node-id" && argv[i + 1]) {
      nodeId = argv[i + 1];
      i += 1;
    } else if (a === "--node-id-file" && argv[i + 1]) {
      nodeIdFile = argv[i + 1];
      i += 1;
    } else if (a === "--buffer" && argv[i + 1]) {
      bufferFile = argv[i + 1];
      i += 1;
    } else if (a === "--leaf") {
      leafMode = true;
    } else if (a === "--anchor" && argv[i + 1]) {
      anchorId = argv[i + 1];
      i += 1;
    } else if (a === "--anchor-file" && argv[i + 1]) {
      anchorFile = argv[i + 1];
      i += 1;
    } else if (a === "--index" && argv[i + 1]) {
      index = Number.parseInt(argv[i + 1], 10);
      i += 1;
    } else if (a === "--password" && argv[i + 1]) {
      password = argv[i + 1];
      i += 1;
    } else if (a === "--help" || a === "-h") {
      stderr.write(`Usage:
  Anchor (trust root): buffer bytes must derive to this node id (Merkle root v3).
    validate-merkle-node.js --node-id HEX64 --buffer PATH

  Leaf: recompute leaf digest from anchor + index + password (buffer not used).
    validate-merkle-node.js --leaf --node-id HEX64 --anchor ANCHOR --index N --password HEX

  Read node id from file instead of --node-id:
    --node-id-file PATH

  Default --buffer is buffer.txt next to this script.
`);
      exit(0);
    }
  }

  if (nodeIdFile.length > 0) {
    nodeId = readAnchorFromFile(nodeIdFile);
  }

  if (nodeId.length === 0) {
    throw new Error("provide --node-id HEX or --node-id-file PATH");
  }

  if (leafMode) {
    if (anchorFile.length > 0) {
      anchorId = readAnchorFromFile(anchorFile);
    }
    if (anchorId.length === 0) {
      throw new Error("leaf mode requires --anchor or --anchor-file");
    }
    if (!Number.isFinite(index) || index < 0) {
      throw new Error("leaf mode requires --index N (non-negative integer)");
    }
    if (password.length === 0) {
      throw new Error("leaf mode requires --password");
    }
  }

  return {
    nodeId: normalizeHexId(nodeId),
    bufferFile,
    leafMode,
    anchorId: normalizeHexId(anchorId),
    index,
    password,
  };
};

const validateAnchor = (options) => {
  const { nodeId, bufferFile } = options;
  if (!fs.existsSync(bufferFile)) {
    throw new Error(`missing buffer file: ${bufferFile}`);
  }
  const rootSecretBuffer = fs.readFileSync(bufferFile);
  if (rootSecretBuffer.length === 0) {
    throw new Error("buffer file is empty");
  }
  const derived = normalizeHexId(deriveMerkleRootV3Hex(rootSecretBuffer));
  const ok = derived === nodeId;
  return {
    ok,
    message: ok
      ? "node id matches Merkle root v3 derived from buffer."
      : "node id does NOT match derived root from buffer.",
    derived,
  };
};

const validateLeaf = (options) => {
  const { nodeId, anchorId, index, password } = options;
  const payload = `${anchorId}:${String(index)}:${password}`;
  const expected = normalizeHexId(digestLeaf(payload));
  const ok = expected === nodeId;
  return {
    ok,
    message: ok
      ? "node id matches digestLeaf(anchor:index:password)."
      : "node id does NOT match digestLeaf(anchor:index:password).",
    derived: expected,
  };
};

const main = () => {
  const options = parseArgs();

  const log = createOperationLog({
    scriptDir: __dirname,
    fileNamePrefix: "validate-merkle-node",
    summary: options.leafMode
      ? "Verify leaf node id equals digestLeaf(anchor:index:password) for RemotePlayWorld agent credentials."
      : "Verify node id equals Merkle root v3 derived from buffer (trust anchor / .root consistency).",
  });
  const { err, flush } = log;

  if (options.leafMode) {
    const result = validateLeaf(options);
    err(`${result.message}\n`);
    if (!result.ok) {
      err(`expected: ${result.derived}\n`);
      err(`got:      ${options.nodeId}\n`);
    }
    flush();
    exit(result.ok ? 0 : 1);
  }

  const result = validateAnchor(options);
  err(`${result.message}\n`);
  if (!result.ok) {
    err(`derived from buffer: ${result.derived}\n`);
    err(`node id given:       ${options.nodeId}\n`);
  }
  flush();
  exit(result.ok ? 0 : 1);
};

try {
  main();
} catch (err) {
  stderr.write(String(err?.message ?? err));
  stderr.write("\n");
  exit(1);
}
