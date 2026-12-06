"use strict";

const fs = require("node:fs");
const path = require("node:path");

function createStore(filePath) {
  const file = path.resolve(filePath);
  const dir = path.dirname(file);

  function ensure() {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify({ schema: "samurai-x10-store/v1", tasks: {} }, null, 2) + "\n", { mode: 0o600, flag: "wx" });
    }
  }

  function read() {
    ensure();
    const raw = fs.readFileSync(file, "utf8");
    const data = JSON.parse(raw);
    if (data.schema !== "samurai-x10-store/v1" || !data.tasks || typeof data.tasks !== "object") {
      throw new Error("X10_STORE_SCHEMA_INVALID");
    }
    return data;
  }

  function write(data) {
    ensure();
    const temp = file + "." + process.pid + ".tmp";
    fs.writeFileSync(temp, JSON.stringify(data, null, 2) + "\n", { mode: 0o600 });
    fs.renameSync(temp, file);
    try { fs.chmodSync(file, 0o600); } catch {}
  }

  function create(task) {
    const data = read();
    if (data.tasks[task.id]) throw new Error("X10_TASK_ALREADY_EXISTS");
    data.tasks[task.id] = task;
    write(data);
    return task;
  }

  function get(id) {
    return read().tasks[String(id)] || null;
  }

  function update(task) {
    const data = read();
    if (!data.tasks[task.id]) throw new Error("X10_TASK_NOT_FOUND");
    data.tasks[task.id] = task;
    write(data);
    return task;
  }

  function list(limit = 50) {
    const n = Math.max(1, Math.min(Number(limit) || 50, 200));
    return Object.values(read().tasks).sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, n);
  }

  function health() {
    ensure();
    const stat = fs.statSync(file);
    return { ok: true, persistent: true, atomicReplace: true, multiProcessSafe: false, storeBytes: stat.size, mode: (stat.mode & 0o777).toString(8) };
  }

  return { create, get, update, list, health, file };
}

module.exports = { createStore };
