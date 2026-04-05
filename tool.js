#!/usr/bin/env node
"use strict";

/*
================================================================================
kusyyeush.js — documentation
================================================================================

Purpose
-------
Derives a fixed 256-bit root value (64 lowercase hex characters) from the raw
bytes in a local file named buffer.txt sitting next to this script. The
derivation uses scrypt (Node.js crypto.scryptSync) so the mapping from file
contents to root is intentionally slow and memory-hard.

This script is intended for workflows where a long-lived “root” commitment must
stay stable: every consumer that must reproduce the same root must use the same
buffer.txt bytes, the same domain label, the same salt recipe, the same scrypt
parameters, and the same output length (32 bytes before hex encoding).


Inputs and files
----------------
- buffer.txt (required): read in full as a binary Buffer. No encoding is applied
  by this script; UTF-8 text, random bytes, or structured secrets should be
  written to the file exactly as you want them hashed. Trailing newlines in the
  file are part of the secret unless you remove them.
- Path: __dirname/buffer.txt — always relative to this script’s directory, not
  the shell’s current working directory.


Output
------
- One line of operational notes (stderr-style messaging is avoided; notes are on
  stdout before the hex line in this implementation — only the final line is
  the pure hex root for piping if you change the script to split lines; currently
  the script prints a short banner then the hex root on the last line).


Evolution of the hashing design (historical)
--------------------------------------------
v1 (earlier interactive prototype, repository-local, since removed):
  root = SHA-256( DOMAIN_V1 || UTF-8(passphrase) )
  Interactive passphrase only. Fast hash, not a password KDF; fine for high-
  entropy secrets but weak for human-chosen passwords.

v2 (interactive kusyyeush prototype with email + passphrase):
  salt = SHA-256( DOMAIN_V2 || UTF-8(normalized_email) )
  key  = scrypt( UTF-8(passphrase), salt, dkLen=32, params )
  root = hex(key)
  scrypt replaced plain SHA-256 for the secret. Email participated only in the
  salt, so the same passphrase with different emails produced different roots.

v3 (this file — buffer.txt, no prompts):
  salt = SHA-256( DOMAIN_V3 )
  key  = scrypt( raw_bytes_from_buffer.txt, salt, dkLen=32, params )
  root = hex(key)
  No email and no interactive password. The entire secret is assumed to live in
  buffer.txt (high entropy recommended). Salt is fixed per application label so
  different products or policy versions can use different DOMAIN_V3 strings.


Pipeline (v3, step by step)
---------------------------
1) Load DOMAIN_V3 as a UTF-8 byte string constant (application / policy label).
2) salt = SHA-256(DOMAIN_V3). That yields 32 bytes used as the scrypt “salt”
   argument. It is deterministic and public in source; security rests on the
   secrecy and entropy of buffer.txt and on scrypt’s difficulty.
3) password = Buffer read from buffer.txt (binary).
4) key = scryptSync(password, salt, dkLen=32, SCRYPT_PARAMS).
5) root = lowercase hex encoding of key (64 characters).


SCRYPT_PARAMS — every field
---------------------------
Node maps these to Colin Percival’s scrypt (RFC 7914). scrypt combines Salsa20/8,
PBKDF2-HMAC-SHA256, and a large pseudorandom buffer to force memory cost.

N (option name: N)
  CPU and memory cost parameter. scrypt builds a large mixing buffer whose size
  grows with N and r. Larger N increases work for attackers who try many guesses
  at buffer.txt contents. Here N = 65536 (2^16), a commonly cited conservative
  choice when memory allows.

r (option name: r)
  Block size parameter in the mixing step. It scales the size of blocks processed
  per mixing round together with N. Here r = 8, a conventional pairing with the
  chosen N in many deployments.

p (option name: p)
  Parallelism / “parallelization” parameter. It is the number of independent
  scrypt chains that run and contribute to the final mixing. Here p = 1, meaning
  no parallel chains; raising p increases CPU use and can interact with memory
  limits in Node’s implementation.

maxmem (option name: maxmem)
  Hard cap in bytes that Node’s scrypt implementation will allow for internal
  allocation while deriving the key. It must be large enough for the chosen
  N, r, and p or scryptSync throws. This script sets 128 * 1024 * 1024 (128 MiB)
  so N=65536, r=8, p=1 can run under typical Node defaults. If you lower maxmem,
  you may need to lower N (and document a new policy version / DOMAIN label).


dkLen (derived key length — not inside SCRYPT_PARAMS object but part of the API)
  This script requests 32 bytes (256 bits) from scrypt, then hex-encodes them.
  Changing dkLen changes the root format and must be versioned.


Operational notes
-----------------
- Treat buffer.txt like a cryptographic secret: permissions, backups, and disk
  encryption matter.
- Changing DOMAIN_V3, salt construction, SCRYPT_PARAMS, or dkLen changes every
  root; version those changes with a new DOMAIN label and coordinated rollout.
- Reproducibility: any verifier must implement the same bytes-in to hex-out
  pipeline; “almost the same” parameters are not compatible.

================================================================================
*/

const { createHash, scryptSync } = require("node:crypto");
const fs = require("node:fs");
const path = require("node:path");
const { stdout, stderr, exit } = require("node:process");
const { createOperationLog } = require("./operation-log.js");

const DOMAIN_V3 = Buffer.from("agent-play:merkle-root:v3:scrypt-file", "utf8");
const BUFFER_FILE = "buffer.txt";
const SCRYPT_KEY_BYTES = 32;
const SCRYPT_PARAMS = {
  N: 65536,
  r: 8,
  p: 1,
  maxmem: 128 * 1024 * 1024,
};

const saltV3 = () => createHash("sha256").update(DOMAIN_V3).digest();

const main = () => {
  const log = createOperationLog({
    scriptDir: __dirname,
    fileNamePrefix: "tool-merkle-root-v3",
    summary:
      "Derive anchor id (Merkle root v3) from buffer.txt via scrypt; output matches .root used for RemotePlayWorld trust anchor.",
  });
  const { err, note, flush } = log;

  const bufferPath = path.join(__dirname, BUFFER_FILE);
  if (!fs.existsSync(bufferPath)) {
    err(`Missing ${bufferPath}. Create buffer.txt next to this script.\n`);
    flush();
    exit(1);
  }

  const secretMaterial = fs.readFileSync(bufferPath);
  if (secretMaterial.length === 0) {
    err(`${bufferPath} is empty.\n`);
    flush();
    exit(1);
  }

  const salt = saltV3();
  const derived = scryptSync(
    secretMaterial,
    salt,
    SCRYPT_KEY_BYTES,
    SCRYPT_PARAMS,
  );
  const rootHex = derived.toString("hex");

  const banner =
    "Merkle root (v3): scrypt(dkLen=32) over buffer.txt bytes; salt=SHA-256(domain label). See file header comment for full spec.\n";
  stdout.write(banner);
  stdout.write(`${rootHex}\n`);
  note(`${banner}${rootHex}\n`);
  flush();
};

try {
  main();
} catch (err) {
  stderr.write(String(err?.stack ?? err));
  stderr.write("\n");
  exit(1);
}
