"use strict";

const { ProviderRegistry } = require("./provider-registry");

// Empty by default. Deployment code may explicitly register providers before use;
// ProviderRegistry keeps every provider disabled unless enabled by an operator.
module.exports = new ProviderRegistry();
