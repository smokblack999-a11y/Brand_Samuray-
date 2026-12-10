# SAMURAI Mail Intelligence V1 — Provider Reality Check

Audit date: 2026-12-11
Scope: public provider documentation and public DNS snapshot from 2026-12-09.
Branch: feat/samurai-mail-intelligence-v1

## Decision model

- CLOSED_TO_NEW_SIGNUPS: provider explicitly says new addresses/accounts cannot be created.
- EXISTING_CUSTOMERS_ONLY: new/secondary addresses require an existing eligible customer account or subscription.
- SIGNUP_DOCUMENTED: provider publicly documents a way to create an address; this does not guarantee a particular local-part is available.
- LEGACY_OR_MIGRATION_RISK: legacy address family is supported/migrating, but current new-signup eligibility is not established.
- UNKNOWN: evidence is insufficient; do not infer availability from DNS.

## Provider findings

| Domain | Provider | Signup status | Evidence / interpretation |
|---|---|---|---|
| comcast.net | Comcast/Xfinity | CLOSED_TO_NEW_SIGNUPS | Xfinity says new comcast.net accounts cannot be created since June 2024. Existing users can keep using their mailbox. |
| btinternet.com | BT | CLOSED_TO_NEW_SIGNUPS | BT says new BT Email addresses were withdrawn in October 2022; extra addresses remain possible for eligible existing Standard/Premium accounts. Basic excludes new addresses. |
| earthlink.net | EarthLink | UNKNOWN / PLAN-DEPENDENT | Official help documents IMAP/SMTP settings. A separate hosting help article describes mailbox creation for hosted domains, not necessarily consumer @earthlink.net signup. Do not conflate the two products. |
| sfr.fr | SFR | UNKNOWN | DNS confirms mail infrastructure. No current authoritative signup eligibility evidence captured in this pass. |
| roadrunner.com | Spectrum/Road Runner | CLOSED_TO_NEW_SIGNUPS | Spectrum says email is no longer available to new customers; a verified Spectrum employee says new and not-yet-configured existing customers lost signup after 2024-06-13. Existing accounts may continue. |
| telia.com | Telia | CLOSED_TO_NEW_SIGNUPS (Telia Webmail) | Telia says new Webmail accounts cannot be created or purchased since 2025-10-01; service is now an add-on for customers with a qualifying Telia mobile, broadband or TV service. |
| sympatico.ca | Bell/Sympatico | LEGACY_OR_MIGRATION_RISK | Bell publishes current server settings. The available creation instructions found were in a 2007-era guide and are not sufficient evidence of present-day new signup. |
| orange.fr | Orange | EXISTING_CUSTOMERS_ONLY | Orange permits secondary mailboxes (up to nine) for holders of an Internet/Open contract, with account authentication and household/Livebox checks. |
| free.fr | Free | EXISTING_CUSTOMERS_ONLY | Free documents free mailbox creation through the Freebox subscriber area; the documented path is for Freebox subscribers. |
| skynet.be | Proximus (legacy domain) | LEGACY_OR_MIGRATION_RISK | Proximus confirms existing skynet.be and belgacom.net addresses still work and documents creation of a new proximus.be address in MyProximus. It does not establish new skynet.be issuance. |
| ziggo.nl | Ziggo | EXISTING_CUSTOMERS_ONLY | Ziggo says customers with Ziggo Internet can create up to six email addresses in Mijn Ziggo. |
| tele2.nl | Tele2 NL | UNKNOWN / LEGACY_RISK | DNS records exist, but current new-address eligibility and official mailbox provisioning evidence were not established. |
| videotron.ca | Videotron | UNKNOWN / CUSTOMER-SERVICE DEPENDENT | Official docs publish IMAP/SMTP settings and account setup, but this pass did not find authoritative evidence that a new @videotron.ca mailbox can be opened today. |
| iprimus.com.au | iPrimus | LEGACY_OR_MIGRATION_RISK | Secondary user-posted evidence quotes an iPrimus transition notice: legacy email service moved to The Messaging Company in 2026, with a stated 8 May 2026 deadline later reportedly extended. As this is not an official source captured here, verify directly before relying on the migration/deadline details. Do not assume iPrimus still provisions new mailboxes. |
| juno.com | Juno | UNKNOWN / LEGACY_RISK | Official help documents POP3/SMTP client setup, but does not establish current new-user registration availability or IMAP support. |
| neuf.fr | SFR (legacy domain) | LEGACY_OR_MIGRATION_RISK | DNS routes inbound mail through SFR infrastructure. Current new issuance of @neuf.fr was not established; do not treat the legacy domain as independently open for signup. |
| bluewin.ch | Swisscom/Bluewin | SIGNUP_DOCUMENTED | Swisscom says users can create a Bluewin email address free of charge and publishes current IMAP/SMTP settings. Eligibility and regional/account requirements should still be checked in the signup flow. |
| posteo.de | Posteo | PAID_PROVIDER / DOMAIN_CHECK_REQUIRED | Public secondary documentation describes paid signup and IMAP/SMTP setup, but this audit did not capture a primary Posteo help source confirming current domain suffixes and price. Not a free mailbox candidate until verified directly. |

## Verified protocol documentation captured

| Provider | IMAP | SMTP | Evidence |
|---|---|---|---|
| EarthLink | imap.earthlink.net:993 SSL/TLS | smtpauth.earthlink.net:587 STARTTLS | Official EarthLink support |
| Orange | imap.orange.fr:993 SSL/TLS | smtp.orange.fr:465 SSL/TLS | Official Orange support; POP/IMAP disabled by default on newly created mailboxes; dedicated app password recommended |
| Free | imap.free.fr:993 SSL | smtp.free.fr:587 STARTTLS or 465 | Official Free support |
| Telia | mailin.telia.com:993 SSL | mailout.telia.com:465 SSL or 587 | Official Telia support |
| Videotron | imap.videotron.ca:993 SSL/TLS | smtp.videotron.ca:465 SSL/TLS | Official Videotron support |
| Ziggo | imap.ziggo.nl:993 TLS/SSL | smtp.ziggo.nl:587 STARTTLS/TLS/SSL | Official Ziggo support |
| Bell/Sympatico | imap.bell.net:993 SSL | smtphm.sympatico.ca:587 TLS/SSL | Official Bell support |
| Bluewin | imaps.bluewin.ch:993 | smtpauths.bluewin.ch:465 | Official Swisscom support |
| BT | Official BT settings page exists; exact values not transcribed in this audit | Official BT settings page exists; exact values not transcribed in this audit | Official BT help |
| Juno | POP3 pop.juno.com:995 SSL (official guide); IMAP not documented in captured guide | smtp.juno.com:465 SSL | Official Juno help |

## DNS snapshot interpretation

The 2026-12-09 public DNS run found MX, SPF and DMARC records for all 18 queried domains. This proves that DNS records existed at that observation time. It does not prove:
- a mailbox exists for a specific local part;
- the provider accepts new registrations;
- a user can access the mailbox from Kazakhstan;
- SMTP/IMAP authentication succeeds;
- a domain is owned by the brand name listed in the seed registry.

The live DNS JSON and SQLite artifacts remain the evidence for raw DNS responses. This document does not replace them.

## Commercial assessment

For a product that needs a legitimately created, user-controlled mailbox, the highest-confidence leads from this pass are:
1. Bluewin — signup documented as free; confirm actual eligibility and terms in Swisscom signup.
2. Proximus — new proximus.be address documented in MyProximus; skynet.be remains a legacy domain, not a new-signup promise.
3. Free, Orange, Ziggo — address creation is tied to an existing eligible customer relationship, not a general public signup.

Do not build a mailbox-creation product around Comcast, BT, Roadrunner or Telia as new-account sources: official sources explicitly close new signups or new account creation.

No automated account registration, mailbox probing, SMTP login, password testing, or scraping of private user data was performed.

## Sources

- Xfinity: https://www.xfinity.com/support/articles/account-email-information
- BT new address eligibility: https://www.bt.com/help/email/manage-email-account/account-set-up/how-do-i-create-and-activate-a-new-bt-email-address-
- BT settings overview: https://www.bt.com/help/email/manage-email-account
- Spectrum new mailbox policy: https://www.spectrum.net/support/internet/create-spectrum-email-account
- Spectrum employee confirmation re Road Runner: https://community.spectrum.net/discussion/177331/road-runner-email
- Telia Webmail terms and server settings: https://www.telia.se/support/appar-och-tjanster/guider/fragor-och-svar-om-telia-webmail
- Orange secondary mailbox creation: https://assistance.orange.fr/article/creer-un-compte-utilisateur-ou-une-boite-mail-secondaire_72751
- Orange external mail client setup: https://assistance.orange.fr/oid/964290
- Free mailbox creation: https://assistance.free.fr/articles/604
- Free IMAP/SMTP setup: https://assistance.free.fr/articles/609
- Proximus/Skynet mailbox access and creation: https://www.proximus.be/support/en/personal/zwpr_support/scatr_internet/scatr_mail_web/scatr_mailbox_trouble/sfaqr_mail_global.html
- Ziggo mailbox creation: https://www.ziggo.nl/klantenservice/e-mail/e-mailadres-aanmaken
- Ziggo IMAP/SMTP settings: https://www.ziggo.nl/klantenservice/e-mail/serverinstellingen
- EarthLink IMAP/SMTP settings: https://help.earthlink.net/portal/en/kb/articles/email-server-settings
- Videotron IMAP/SMTP settings: https://www.videotron.com/en/support/internet/email/configure-email
- Bell/Sympatico settings: https://support.bell.ca/internet/email/how-to-use-bell-mail?prov=ON&step=5
- Swisscom Bluewin creation: https://www.swisscom.ch/en/residential/help/e-mail/webmail.html
- Swisscom Bluewin IMAP/SMTP: https://www.swisscom.ch/en/residential/help/e-mail/setup.html
- Juno POP/SMTP setup: https://help.juno.com/support/email/tbird.html
- iPrimus transition evidence (community discussion quoting customer notice; secondary, not authoritative): https://forums.whirlpool.net.au/archive/3qrrr28l
