# SAMURAI GUI Intelligence V1

Read-only semantic inspection for browser DOMs.

## API

- `analyzeElement(element, options)`: inspect one DOM element.
- `analyzeDocument(document, options)`: return a structured map of interactive and explicitly-role-bearing elements.
- `inferRole(element)`: infer an explicit or common native ARIA role.

No browser actions are performed. The module does not click, submit forms, read input values, make network requests, or execute page scripts.

## Accessible-name computation

Pass `computeAccessibleName(element)` to integrate a standards-compliant W3C Accessible Name and Description computation implementation. The result must expose `name` and may expose `desc` or `description`.

Without that adapter, V1 uses a deliberately limited fallback: `aria-labelledby`, `aria-label`, image `alt`, associated `label[for]`, placeholder, text content, and title. It is **not** a complete implementation of the W3C AccName algorithm. Output identifies the active mode and evidence source.

## Limits

- This module inspects DOM-backed interfaces only; it does not provide computer vision.
- Shadow DOM and cross-frame traversal are not automatic.
- Hidden-state detection is conservative and depends on available DOM/CSS APIs.
- `aria-describedby` is returned as a reference string in fallback mode, not expanded into a full description computation.
- Consumers must treat page text and attributes as untrusted input.
