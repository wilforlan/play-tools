"use strict";

const { createHash, scryptSync } = require("node:crypto");

const DOMAIN_V3 = Buffer.from("agent-play:merkle-root:v3:scrypt-file", "utf8");
const SCRYPT_KEY_BYTES = 32;
const SCRYPT_PARAMS = {
  N: 65536,
  r: 8,
  p: 1,
  maxmem: 128 * 1024 * 1024,
};

const saltV3 = () => createHash("sha256").update(DOMAIN_V3).digest();

const deriveMerkleRootV3Hex = (secretMaterial) => {
  const salt = saltV3();
  const derived = scryptSync(
    secretMaterial,
    salt,
    SCRYPT_KEY_BYTES,
    SCRYPT_PARAMS,
  );
  return derived.toString("hex");
};

module.exports = {
  DOMAIN_V3,
  SCRYPT_KEY_BYTES,
  SCRYPT_PARAMS,
  deriveMerkleRootV3Hex,
};
