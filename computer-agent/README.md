# SAMURAI Computer Agent (P0)

A loopback-only Playwright worker used by the Core X10 Browser Adapter.

## Security contract

- Listens only on `127.0.0.1`.
- Requires `COMPUTER_AGENT_API_KEY` for job submission and retrieval.
- Requires `COMPUTER_AGENT_ALLOWED_HOSTS`; requested hosts must be a subset of this owner-controlled list.
- Accepts only `navigate` and `read` actions. Mutating actions are rejected.
- Supports authenticated DELETE cancellation for a known running job; cancellation closes the Playwright browser process.
- Uses a loopback HTTPS CONNECT egress proxy that resolves each destination once, rejects non-public IPv4/IPv6 answers, and connects to the selected IP address directly. Chromium uses this proxy with loopback bypass disabled and QUIC disabled.
- Allows only HTTPS on TCP port 443; non-standard ports and non-allowlisted hosts are denied.
- Does not accept credentials in URLs or automate passwords, OTPs, payments, account changes, or other mutating actions.

Set the same allowlist in Core's `X10_BROWSER_ALLOWED_HOSTS` and worker's `COMPUTER_AGENT_ALLOWED_HOSTS`.

## Security limitations — not production-certified

The proxy pins the actual TCP connection to an IP from the DNS answer set, preventing a second DNS lookup between policy check and connect. This is stronger than browser request interception alone, but it is not a complete OS-level sandbox. The worker still requires deployment-level egress policy that denies direct outbound traffic from the browser process, tests against the exact Chromium build and deployment network, and external verification before production use. DNS rebinding, proxy bypass, IPv6 handling, and browser non-HTTP channels must pass integration tests in the target runtime before the security gate can be marked VERIFIED.
