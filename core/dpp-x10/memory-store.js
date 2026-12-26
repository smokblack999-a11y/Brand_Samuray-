"use strict";

// Test adapter only. Production deployments must provide a transactional durable store.
function createMemoryDppStore() {
  const rows = new Map();
  return {
    rows,
    async createPassport({ passport, version }) {
      if (rows.has(passport.passportId)) return { ok: false };
      rows.set(passport.passportId, structuredClone({ passport, versions: [version] }));
      return { ok: true };
    },
    async getPassport(passportId) {
      const value = rows.get(passportId);
      return value ? structuredClone(value) : null;
    },
    async appendVersion({ passportId, expectedVersion, version }) {
      const current = rows.get(passportId);
      if (!current || current.passport.currentVersion !== expectedVersion) return { ok: false };
      if (version.version !== expectedVersion + 1) return { ok: false };
      current.versions.push(structuredClone(version));
      current.passport.currentVersion = version.version;
      current.passport.contentHash = version.contentHash;
      rows.set(passportId, current);
      return { ok: true };
    }
  };
}

module.exports = { createMemoryDppStore };
