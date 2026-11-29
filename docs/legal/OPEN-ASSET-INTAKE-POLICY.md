# SAMURAI Open Asset Intake Policy

Status: adopted for the `samurai-functions-v1` work branch only.
Purpose: reuse third-party assets safely and accelerate SAMURAI without importing avoidable license, privacy, or supply-chain risk.

## License decision rules

- **CC0 1.0**: preferred for standalone creative assets when the original source and rights statement can be verified. Attribution is not legally required by CC0, but retain provenance as a project practice.
- **CC BY 4.0**: generally acceptable for commercial use and adaptation when attribution, license link, change notices, and other required notices are preserved. Do not imply endorsement.
- **CC BY-SA 4.0**: only after checking how the adaptation and distribution would interact with ShareAlike obligations. Avoid embedding it into proprietary product surfaces unless legal review confirms the intended distribution is compatible.
- **CC BY-NC variants**: reject for SAMURAI commercial product, customer deployments, paid bundles, or monetized marketing unless the rights holder gives separate commercial permission.
- **CC BY-ND variants**: reject for assets that SAMURAI would crop, recolor, animate, translate, edit, or otherwise adapt. Use only for a narrowly reviewed, unchanged use if it is actually useful.
- **CC BY-NC-SA / CC BY-NC-ND**: reject by default for commercial SAMURAI use.
- **Software/code**: do not use Creative Commons as the software license. Prefer software-specific licenses (MIT, Apache-2.0, BSD, GPL/LGPL, etc.) and review dependencies, patent terms, notice obligations, and compatibility before inclusion.
- **Datasets**: assess copyright, database rights, terms of service, privacy, personal data, and provenance separately. A CC label alone is not enough.

## Intake checklist (must be completed before adoption)

For every external asset or resource:
1. Record exact title/name and asset type (code, font, icon, image, model, dataset, docs, audio/video).
2. Record canonical source URL and a retrieval date.
3. Record the creator/rightsholder and the exact license/version (link to legal code, not only a badge).
4. Verify the license applies to this exact asset—not just its repository or page.
5. Check commercial use, derivative/adaptation, redistribution, attribution, ShareAlike, patent, trademark, privacy, and third-party components as relevant.
6. Save the original license/notice text or a stable copy/commit hash when feasible.
7. Record modifications and the intended SAMURAI usage location.
8. Keep an attribution/notice file when required.
9. Run security review for code: provenance, maintenance, dependency tree, install scripts, permissions, secrets, and tests.
10. Mark the outcome: `ACCEPT`, `REJECT`, or `REVIEW`. Do not add anything marked REVIEW or REJECT to builds.

## Attribution template

```text
Asset:
Creator/rightsholder:
Source URL:
License (exact version):
License URL:
Retrieved on (UTC date):
Changes made:
SAMURAI usage:
Decision: ACCEPT | REJECT | REVIEW
Notes:
```

## Initial candidate sources (not approvals)

- Creative Commons Search portal: https://search.creativecommons.org/
- Openverse: https://openverse.org/
- Wikimedia Commons: https://commons.wikimedia.org/

A search result is only a candidate. Verify the exact asset page and rights before downloading or integrating.

## Product guardrails

- Do not import assets just to make the interface look fuller.
- Prioritize assets with measurable product value: onboarding illustrations, explainers, documentation figures, and carefully selected interface imagery.
- For UI icons, fonts, code, and SDKs, prefer a dedicated software license and minimal dependency footprint.
- No external assets or dependencies are added by this policy file itself.
- No paid actions are authorized by this document.

## Official references

- CC license list: https://creativecommons.org/licenses/list.en
- CC FAQ (software recommendation and reuse guidance): https://creativecommons.org/faq/
- CC BY 4.0: https://creativecommons.org/licenses/by/4.0/
- CC0/public-domain tools: https://creativecommons.org/publicdomain/
