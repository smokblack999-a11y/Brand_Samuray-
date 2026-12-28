# SAMURAI Offline OCR — RU + EN

## Implementation

- OCR engine: Tesseract4Android `4.9.0` (Tesseract 5.5.1 / Leptonica 1.85.0), Standard single-threaded variant.
- Android dependency is resolved from JitPack.
- Language data comes from the official `tesseract-ocr/tessdata_fast` repository, pinned to commit `87416418657359cb625c412a48b6e1d6d41c29bd`.
- Models are not bundled in the APK. The user explicitly starts installation with the browser toolbar action **УСТАНОВИТЬ OCR RU+EN · ОФЛАЙН**.
- Verified model files are stored in the app-private directory `filesDir/samurai-ocr/tessdata`.
- Before installation, each download is checked against its exact size and Git blob SHA-1. The file is installed with same-directory atomic replacement only after verification; a failed download does not delete the previous model. Model integrity is rechecked when the private file's size or modification timestamp changes, rather than hashing both ~8 MB model files on every screenshot.
- Recognition runs locally from the captured JPEG bytes. No OCR inference request is sent to a cloud service.
- If models are absent or invalid, screenshot capture still works, but OCR is omitted. No silent model download occurs.
- OCR output is capped to 12,000 raw characters before redaction, then capped to 3,000 output characters. Redaction covers email, phone, Luhn-valid payment-card numbers, bearer credentials, common key/value secrets, JWT-shaped tokens, and PEM private-key blocks. This is defense in depth, not a guarantee that all sensitive content is removed.
- OCR text is attached to the read-only ObservationFrame after a consented screenshot capture. The Engine already requires `allow_page_context_to_llm=true` for this execution path; screenshot capture separately requires `store_screenshots=true`.

## Pinned language models

| Language | File size | Git blob SHA-1 |
|---|---:|---|
| Russian (`rus`) | 3,861,738 bytes | `b146cb2263acbc6383f8e92ea0ce759537687bb8` |
| English (`eng`) | 4,113,088 bytes | `bbef4675053b5b468cdb477053e28b1c698ba08e` |

Total model payload: 7,974,826 bytes (~7.61 MiB).

The SHA-1 values above are Git blob object IDs, not ordinary SHA-1 checksums of the file contents. Verification includes the Git blob header (`blob <size>\\0`) before hashing.

## Runtime boundaries

- The OCR engine is serialized on the existing single-thread executor because `TessBaseAPI` is not thread-safe.
- OCR runs only as part of an already-authorized screenshot capture; it does not independently capture the screen.
- OCR text is bounded and passed through the existing planner snapshot as part of `observation_frame`.
- OCR is not used to authorize clicks, payments, submissions, deletion, or other sensitive actions. Existing plan validation and human-approval gates remain authoritative.
- This is text recognition, not visual scene understanding. OCR does not replace VLM inference.

## Validation status

- CODE EXISTS: explicit model installation, pinned model versions, Git blob integrity checks, app-private storage, local recognition, bounded/redacted OCR output.
- CODE EXISTS: Android screenshot capture returns OCR text only when models are installed.
- CODE EXISTS: Engine ObservationFrame accepts bounded OCR text and forwards it as part of the current planner snapshot.
- NOT VERIFIED: Gradle dependency resolution, Android build, native ABI packaging, runtime download, recognition quality, and Samsung Galaxy A54 performance.
- NOT VERIFIED: final APK size increase. The library's published AAR is approximately 12 MB; the APK impact depends on packaging and ABI splits.
- NOT IMPLEMENTED: VLM inference.
