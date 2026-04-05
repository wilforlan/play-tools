"use strict";

const fs = require("node:fs");
const path = require("node:path");

const createOperationLog = (options) => {
  const { scriptDir, fileNamePrefix, summary } = options;
  const logsDir = path.join(scriptDir, "logs");
  fs.mkdirSync(logsDir, { recursive: true });
  const stamp = new Date().toISOString().replace(/[:.]/g, "-");
  const logPath = path.join(logsDir, `${fileNamePrefix}-${stamp}.log`);
  const chunks = [];

  const headerLines = [
    `# ${fileNamePrefix}`,
    `# ${new Date().toISOString()}`,
    `# ${summary}`,
    "",
  ];
  chunks.push(headerLines.join("\n"));

  const err = (value) => {
    const s = String(value);
    chunks.push(s);
    process.stderr.write(s);
  };

  const note = (value) => {
    chunks.push(String(value));
  };

  const flush = () => {
    fs.writeFileSync(logPath, chunks.join(""), "utf8");
    process.stderr.write(`\n[operation log: ${logPath}]\n`);
  };

  return { err, note, flush, logPath };
};

module.exports = {
  createOperationLog,
};
