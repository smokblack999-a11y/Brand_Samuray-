"use strict";

const { normalizeDomain } = require("./domain-normalizer");

// Names and domains were transcribed from a user-supplied list.
// They are leads for verification, not proof of current ownership, service,
// mailbox availability, or registration eligibility.
const KNOWN_DOMAIN_SEEDS = Object.freeze([
  { domain: "comcast.net", provider: "Comcast", country: "US" },
  { domain: "btinternet.com", provider: "BT Internet", country: "GB" },
  { domain: "earthlink.net", provider: "EarthLink", country: "US" },
  { domain: "sfr.fr", provider: "SFR", country: "FR" },
  { domain: "roadrunner.com", provider: "Roadrunner", country: "US" },
  { domain: "telia.com", provider: "Telia", country: "SE" },
  { domain: "sympatico.ca", provider: "Sympatico", country: "CA" },
  { domain: "orange.fr", provider: "Orange", country: "FR" },
  { domain: "free.fr", provider: "Free", country: "FR" },
  { domain: "skynet.be", provider: "Skynet", country: "BE" },
  { domain: "ziggo.nl", provider: "Ziggo", country: "NL" },
  { domain: "tele2.nl", provider: "Tele2", country: "NL" },
  { domain: "videotron.ca", provider: "Videotron", country: "CA" },
  { domain: "iprimus.com.au", provider: "iPrimus", country: "AU" },
  { domain: "juno.com", provider: "Juno", country: "US" },
  { domain: "neuf.fr", provider: "Neuf", country: "FR" },
  { domain: "bluewin.ch", provider: "Bluewin", country: "CH" },
  { domain: "posteo.de", provider: "Posteo", country: "DE" }
].map(item => Object.freeze({ ...item, domain: normalizeDomain(item.domain), source: "user_supplied_unverified" })));

const UNRESOLVED_PROVIDER_NAMES = Object.freeze([
  { name: "KPN", reason: "Provider name supplied without an email domain" },
  { name: "Virgin Media", reason: "Provider name supplied without an email domain" },
  { name: "Arcor", reason: "Provider name supplied without an email domain" },
  { name: "Roadrunner", reason: "Provider alias supplied separately; roadrunner.com requires independent validation" }
]);

const BY_DOMAIN = new Map(KNOWN_DOMAIN_SEEDS.map(item => [item.domain, item]));

function findProvider(domain) {
  return BY_DOMAIN.get(normalizeDomain(domain)) || null;
}

function seedKnownDomains(store) {
  return KNOWN_DOMAIN_SEEDS.map(item => store.addDomain({
    ...item,
    provenanceStatus: "unknown"
  }));
}

module.exports = {
  KNOWN_DOMAIN_SEEDS,
  UNRESOLVED_PROVIDER_NAMES,
  findProvider,
  seedKnownDomains
};
