# Agent play tools: anchored Merkle tree and root validation

This document describes how `create-merkle-tree.js`, `validate-merkle-node.js`, `merkle-tree-node.js`, `merkle-root-v3.js`, and `agent-play-merkle.js` work together, how secrets are stored, and how `MerkleTreeNode.prototype.validate` (and the standalone validator CLI) check the trust anchor and optional leaf ids.

All paths below are on your machine; defaults assume the agent-play repo lives at `/Users/williamsisaac/Documents/agent-play` and play-tools at `/Users/williamsisaac/Documents/play-tools`.

## World architecture: RemotePlayWorld and why Merkle trees

**Scale and comparison.** The world will host **many agents**, each carrying **many values** (metrics, state, credentials). Those values are **contrasted** across agents so operators can **compare** behavior, load, and outcomes without collapsing everything into a single opaque blob. A structured tree gives a stable, ordered namespace for those identities.

**Flexible visibility.** Different clients and roles need **different views** of the same world (subsets of agents, redacted fields, or feature-flagged slices). A Merkle tree lets you address **subtrees and leaves** by cryptographic id, so you can expose or prove **only the slice** that policy allows while still anchoring to one **root** everyone agrees on.

**Replication and deltas.** Full world state is large; shipping it on every sync does not scale. With a Merkle-shaped commitment:

- Peers compare **roots** (or inner node ids) to detect **what changed**.
- Sync can send **only the missing or new** material (new leaves, updated subtrees, or compact proofs along the path to the root) instead of the **entire** dataset.
- The recipient **merges** those pieces into **local state** for **RemotePlayWorld** on the client, keeping their store aligned without re-downloading unchanged branches.

**Why these mechanisms.** The **v3 anchor** (`buffer.txt` → scrypt → `.root`) fixes a **single trust root** for the deployment. **Player-chain** leaf and node digests (`digestLeaf` / `digestPair`) bind each agent line to that anchor and to siblings in a **binary** layer structure, matching common Merkle patterns for **diff-friendly** replication and verification. This repo’s scripts are the offline reference for that pipeline.

## Trust anchor: `.root` and Merkle root v3

The file `/Users/williamsisaac/Documents/agent-play/.root` holds a single line: the **anchor root node id**. By convention this value is the **Merkle root v3** hex string (64 lowercase hex characters, 256 bits) produced by the same pipeline documented in `tool.js` (see file header in that script for the history):

1. **Domain label** (UTF-8 bytes): `agent-play:merkle-root:v3:scrypt-file`
2. **Salt** (32 bytes): `SHA-256(domain_label_bytes)`
3. **Input material**: the raw bytes read from `play-tools/buffer.txt` (the “root buffer file”; the secret *before* any hashing)
4. **Derived key** (32 bytes): `scrypt(secret_material, salt, dkLen=32, SCRYPT_PARAMS)`
5. **Anchor id string**: lowercase hex encoding of those 32 bytes

The implementation of steps 2–5 is shared in `merkle-root-v3.js` as `deriveMerkleRootV3Hex(secretMaterial)` so tooling matches `tool.js`.

### `SCRYPT_PARAMS` (Node.js `crypto.scryptSync`)

These must stay fixed for every consumer that compares against `.root`:

| Field   | Value              | Role |
|--------|---------------------|------|
| `N`    | `65536`             | Primary cost parameter; scales CPU and memory use of the mixing loop. |
| `r`    | `8`                 | Block size parameter; used with `N` to size internal buffers (see RFC 7914 / scrypt definition). |
| `p`    | `1`                 | Parallelism (separate mixing chains). `1` means a single chain; higher values increase CPU and interact with `maxmem`. |
| `maxmem` | `128 * 1024 * 1024` | Maximum memory (bytes) Node will allow for this scrypt call; must be large enough for the chosen `N`, `r`, and `p` or the call throws. |

Together with `dkLen = 32`, this defines **Merkle root v3** for this project. If any of the domain string, salt recipe, params, or `dkLen` changes, you must introduce a **new** domain version and migrate every stored anchor and verifier.

## Evolution of hashing (short history)

1. **v1 (retired)**  
   Fast `SHA-256(domain_v1 || passphrase)` for interactive prototypes. Not a password KDF.

2. **v2 (retired)**  
   `scrypt` over a passphrase; salt included a normalized email. Suited interactive use with per-email separation.

3. **v3 (current)**  
   `scrypt` over the **exact bytes** of `buffer.txt`, salt = `SHA-256(fixed domain label only)`. Produces the anchor line stored in `.root`. All validation against the trust anchor uses this pipeline.

Separately, **player-chain Merkle** (SHA-256 with domain-separated leaf and node prefixes) builds the **binary tree over agent leaf ids**. That is independent of scrypt v3 except that leaf derivation **binds** each agent id to the anchor string read from `.root`.

## Tree shape and node ids

### Anchor node

- **Id**: trimmed contents of `.root` (must match Merkle root v3 derived from `buffer.txt`).
- **Password**: none at the anchor; the anchor is not listed in `agent-play-debug.passw`.
- **Children**: one subtree root (or none if leaf count is zero), built from generated agent leaves.

The anchor id is **not** recomputed as `digestPair(left, right)` of its children. It is an **external policy root** you maintain to match the v3 derivation. The binary Merkle structure hangs **under** that anchor for structural integrity of agent leaves.

### Agent leaf nodes

For each index `i` in `0 .. count-1`:

1. Generate `password`: `randomBytes(24)` as lowercase hex (48 hex characters).
2. Set `node_id = digestLeaf(`${anchorRootId}:${i}:${password}`)` where `digestLeaf` is the same as in `packages/web-ui/src/server/agent-play/player-chain/merkle-tree.ts`:

   - Prefix: `agent-play:player-chain:leaf\0` (null-terminated domain string in UTF-8)
   - Payload: UTF-8 string `${anchorRootId}:${i}:${password}`
   - Output: 64-character hex SHA-256 digest

Binding `anchorRootId` into the payload ensures **you cannot mint the same leaf ids without knowing the same anchor line** as in `.root`.

### Internal nodes

Internal nodes use **`digestPair(leftHex, rightHex)`**:

- Prefix: `agent-play:player-chain:node\0`
- Concatenate the two child **id** strings (hex) as UTF-8
- Output: parent id as 64-character hex

Odd fan-in at a level duplicates the last node as in `merkle-tree.ts` (`right = level[i + 1] ?? left`).

Internal nodes have `password: null`.

### `MerkleTreeNode.validate`

Every instance exposes the same method (anchor, internal, or leaf):

```text
validate({ rootSecretBuffer, expectedRootNodeId }) → boolean
```

**Behavior:**

1. Reject if `rootSecretBuffer` is missing, not a `Buffer`, or empty.
2. Reject if `expectedRootNodeId` is missing or empty string.
3. Compute `derived = deriveMerkleRootV3Hex(rootSecretBuffer)`.
4. Return `derived === expectedRootNodeId` using **strict string equality** (same hex digit casing; this implementation uses lowercase).

**Important:** This checks the **trust anchor only**. It does not walk the subtree or verify each leaf password. Any node can call it with the shared anchor id and the same buffer bytes to confirm the anchor string you trust matches the file-derived v3 root.

Typical call for an anchor id `anchorId` and secret file `buffer.txt`:

```js
const fs = require("node:fs");
const { MerkleTreeNode } = require("./merkle-tree-node.js");

const anchorId = fs.readFileSync("/Users/williamsisaac/Documents/agent-play/.root", "utf8").trim();
const rootSecretBuffer = fs.readFileSync("/Users/williamsisaac/Documents/play-tools/buffer.txt");

const node = new MerkleTreeNode({ id: anchorId, children: [] });
const ok = node.validate({
  rootSecretBuffer: rootSecretBuffer,
  expectedRootNodeId: anchorId,
});
```

If `ok` is true, the buffer’s Merkle root v3 equals the node id you passed (usually the anchor’s own id).

The script **`validate-merkle-node.js`** performs the same anchor check without constructing a `MerkleTreeNode` in your own code (documented in the section **CLI: validate-merkle-node.js** below).

## Password ledger: `agent-play-debug.passw`

**Path:** `/Users/williamsisaac/Documents/play-tools/agent-play-debug.passw`  
**Git:** listed in `play-tools/.gitignore` — do not commit.

**One line per generated leaf agent** (no anchor line):

```text
node-id:<64-hex lowercase>/passw:<lowercase hex password>
```

Example (fictional):

```text
node-id:0a1b2c3d4e5f6789.../passw:0011aabbccddeeff...
```

This format is **stable and parseable**: split on `/passw:` after stripping the `node-id:` prefix, or use a regex. It lets you reapply or replay tooling against known ids and passwords without storing them in JSON tree output.

**Regeneration note:** `node_id` is **deterministic** given `(anchorRootId, index, password)`. If you lose the tree JSON but keep `.root`, `agent-play-debug.passw`, and this document, you can recompute each leaf id from its line.

## CLI: `create-merkle-tree.js`

Default anchor file: `/Users/williamsisaac/Documents/agent-play/.root`.

| Flag | Meaning |
|------|--------|
| `--count N` | Number of agent leaf nodes (default `2`). |
| `--root-file PATH` | Override path to anchor file (default agent-play `.root` above). |
| `--buffer PATH` | Buffer file for `--validate` (default `play-tools/buffer.txt`). |
| `--validate` | Read anchor from `--root-file`, buffer from `--buffer`, run `validate`; exits `0` if match, `1` if not. |

**Without `--validate`:**

1. Reads anchor id from the root file.
2. Builds `count` leaves (passwords + ids) and a binary Merkle subtree.
3. Wraps that subtree under an anchor node whose `id` is the file contents.
4. Writes `agent-play-debug.passw` with one line per leaf.
5. Prints JSON **shape** only (`id` + `children`) to stdout — passwords appear **only** in the passw file.

Run:

```bash
node /Users/williamsisaac/Documents/play-tools/create-merkle-tree.js --count 3
node /Users/williamsisaac/Documents/play-tools/create-merkle-tree.js --validate --buffer /Users/williamsisaac/Documents/play-tools/buffer.txt
```

When building a tree (without `--validate`), the script also prints debug views on **stderr**: an ASCII **Merkle tree (node graph)** and a **flat merge ladder** (same leaf order as the passw file). **Stdout** is only the JSON shape. See `README.md` for how to read those sections.

## CLI: `validate-merkle-node.js`

Standalone validator for arbitrary **node id** strings. Exit code **`0`** means the check passed, **`1`** means it failed or arguments were invalid.

### Anchor (trust root): node id + secret buffer

This matches the logic of `MerkleTreeNode.validate` and `deriveMerkleRootV3Hex`: the node id must be exactly the **Merkle root v3** (64 lowercase hex characters) obtained from the raw bytes of the buffer file.

| Flag | Meaning |
|------|--------|
| `--node-id HEX` | Candidate anchor id to test. |
| `--node-id-file PATH` | Read the candidate id from a file (e.g. `.root`); trims whitespace. |
| `--buffer PATH` | Secret file (default: `buffer.txt` next to the script). Must be non-empty. |

On failure, stderr prints the **derived** root from the buffer and the **given** id so you can diff them.

Examples:

```bash
node /Users/williamsisaac/Documents/play-tools/validate-merkle-node.js \
  --node-id "$(node /Users/williamsisaac/Documents/play-tools/tool.js | tail -n 1)" \
  --buffer /Users/williamsisaac/Documents/play-tools/buffer.txt

node /Users/williamsisaac/Documents/play-tools/validate-merkle-node.js \
  --node-id-file /Users/williamsisaac/Documents/agent-play/.root \
  --buffer /Users/williamsisaac/Documents/play-tools/buffer.txt
```

**Important:** The buffer alone never proves a **leaf** or **internal** node id. Those come from the player-chain Merkle (`digestLeaf` / `digestPair`), not from scrypt v3.

### Leaf agent: `--leaf` (anchor + index + password)

To verify that a **64-hex id** is a legitimate leaf for a known anchor, index, and password (as in `agent-play-debug.passw`), use **`--leaf`**. The buffer file is **not** read in this mode.

| Flag | Meaning |
|------|--------|
| `--leaf` | Enable leaf verification. |
| `--node-id HEX` | Candidate leaf id. |
| `--anchor ANCHOR` | Anchor string (same as `.root` line). |
| `--anchor-file PATH` | Read anchor from file instead of `--anchor`. |
| `--index N` | Leaf index `i` in the payload string `anchorRootId:i:password` (see [Agent leaf nodes](#agent-leaf-nodes)). |
| `--password HEX` | The generated leaf password (hex string from the passw line). |

The script computes the same `digestLeaf` digest as the tree builder for that triple and compares it to `--node-id` (case-insensitive hex normalization). On failure, stderr prints **expected** vs **got**.

Example:

```bash
node /Users/williamsisaac/Documents/play-tools/validate-merkle-node.js --leaf \
  --node-id '<64-hex from node-id:...>' \
  --anchor-file /Users/williamsisaac/Documents/agent-play/.root \
  --index 0 \
  --password '<hex after passw:>'
```

Internal (non-leaf) node ids are not verified by this script; you would need the full child subtree or a path to recompute `digestPair` chains.

## Operation logs (`logs/`)

CLI tools **`tool.js`**, **`create-merkle-tree.js`**, and **`validate-merkle-node.js`** write a **timestamped `.log` file** under `play-tools/logs/` on each run (directory is created if missing). The file starts with a short **header** (comment lines) stating **which operation** ran and **what it is for** (RemotePlayWorld anchor, tree build, validation, etc.). Diagnostic output that would normally go to stderr is **duplicated** into that file; **`create-merkle-tree.js`** also appends the **JSON tree shape** to the log (file only, not double-printed to stderr) so you have a full record without breaking stdout piping.

After a successful run, stderr includes a line like `[operation log: .../logs/<name>-<timestamp>.log]`.

`logs/*.log` is listed in `.gitignore`; the folder is kept in the repo via `logs/.gitkeep`.

## File map

| File | Role |
|------|------|
| `merkle-root-v3.js` | Domain label, scrypt params, `deriveMerkleRootV3Hex`. |
| `agent-play-merkle.js` | `digestLeaf`, `digestPair`, `buildMerkleRootHex` (aligned with `merkle-tree.ts`). |
| `merkle-tree-node.js` | `MerkleTreeNode`, tree builders, `serializeShape`, `prettyPrintMerkleTree`. |
| `create-merkle-tree.js` | CLI: build tree, write passw file, optional validate; stderr debug trees. |
| `validate-merkle-node.js` | CLI: verify anchor id vs buffer, or leaf id vs anchor + index + password. |
| `tool.js` | Prints v3 Merkle root hex from local `buffer.txt` (source header names this script). |
| `operation-log.js` | Shared helper: write `logs/<prefix>-<timestamp>.log` with header + tee stderr. |

## Security notes

- Treat `buffer.txt` and `agent-play-debug.passw` as secrets; restrict filesystem permissions.
- The anchor id in `.root` is a **commitment** to `buffer.txt` under v3; anyone who can read `buffer.txt` can recompute the anchor.
- `validate` assumes exact equality of derived hex and stored id; do not trim or re-encode differently across systems.
