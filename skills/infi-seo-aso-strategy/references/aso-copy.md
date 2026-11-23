# Write store copy for the actual platform

Choose the platform and locale before drafting. Produce a coordinated metadata
set for the app, with alternatives if requested, rather than one incompatible
listing for every keyword cluster. Confirm current limits and policies in the
linked official guidance before delivering final metadata; these references were
checked on 2026-10-23.

## Apple App Store

- **Name:** at most 30 characters. Try `[Brand]: [Primary term]` when it fits and
  reads naturally; preserve the actual brand instead of forcing the template.
- **Subtitle:** at most 30 characters. State a useful benefit with complementary
  terms. These limits come from [Apple's product-page guide](https://developer.apple.com/app-store/product-page/).
- **Keyword field:** use relevant comma-separated terms with no spaces after
  commas. Spaces within a phrase are allowed. Avoid repeated words and terms
  already covered by the name, subtitle, or category. Do not include competing
  app names or irrelevant terms. See [Apple's search guidance](https://developer.apple.com/app-store/search/).
- **Length caveat:** Apple's search guide describes 100 characters, while its
  [App Store Connect field reference](https://developer.apple.com/help/app-store-connect/reference/app-information/platform-version-information/)
  specifies 100 bytes. Show both character and UTF-8 byte counts, including commas,
  especially for Czech accents and other non-ASCII text. Until verified in the
  target console/API, use at most 100 UTF-8 bytes as a conservative draft budget;
  explain the documentation discrepancy rather than calling it a universal
  100-character allowance.
- **Duplication:** maximize distinct useful keyword coverage, but do not treat
  zero repeated words between the visible name and subtitle as an absolute rule
  that overrides readable copy. The keyword field should avoid duplication.
- **Description:** explain the core use case, benefits, and supported features.
  Avoid treating repetitive description text as an App Store ranking tactic.

Keep competitor comparisons in the research or appropriate web content; app
subtitles must not reference other apps. Keep claims accurate to the shipping
product. See [Apple's metadata rules, section 2.3](https://developer.apple.com/app-store/review/guidelines/#accurate-metadata).

## Google Play

Draft these fields separately from iOS:

| Field | Maximum length | Purpose |
| --- | --- | --- |
| App name | 30 characters | Brand and the clearest relevant primary term |
| Short description | 80 characters | Main benefit and distinguishing use case |
| Full description | 4,000 characters | Useful explanation of tasks, features, and benefits |

Google Play does not use the iOS subtitle or hidden keyword-field format. Use
keywords naturally in readable copy; do not apply iOS's keyword deduplication
strategy as a ban on normal repetition in prose. Avoid keyword stuffing and
irrelevant promotional claims. See [Google Play's listing fields and guidance](https://support.google.com/googleplay/android-developer/answer/9859152?hl=en).

## Screenshot captions and final checks

Draft five benefit-led screenshot headlines, roughly four to six words each,
paired with the real screen or feature that substantiates the promise. Localize
for readability and fit rather than enforcing an English word count everywhere.
Use search language when natural, but optimize captions for human comprehension
and conversion. Apple describes screenshots as product/search-result assets;
its cited guidance does not establish screenshot OCR as a keyword ranking factor.
Do not promise OCR indexing or ranking gains from image text.

Show counts for all constrained text fields. Check separators, localization,
keyword coverage, and actual product claims. If a field fails a limit, revise it
before presenting it as ready to paste; unresolved console-specific validation
must be identified explicitly.
