# Repeatable HospitalBooks recopy and mapping validation

## Purpose

A HospitalBooks archive run is a dated source snapshot. Approved service mappings are held separately in Veridian's `legacy_service_mappings` table and are keyed by source system, source database and the original HospitalBooks `Service_ID`. They are not keyed by archive run, archive row ID or row ordinal. A new archive run therefore does not need to recreate or overwrite the approved mapping decisions.

The reviewed decision manifest at `src/scripts/legacyServiceMappingDecisions.json` remains the version-controlled record of the reviewed service-to-catalogue decisions. Apply it only when intentionally adding/reconciling decisions; do not reapply it as part of every archive copy.

## Safe recopy sequence

1. Back up the Veridian database.
2. Preview the source archive:
   ```bash
   npm run legacy:archive
   ```
3. Execute a new full snapshot with a unique run key. Do not reuse the 10 December run key:
   ```bash
   npm run legacy:archive -- --execute --run-key=hospitalbooks-full-archive-YYYY-MM-DD
   ```
4. Validate the saved mapping registry against that exact completed snapshot:
   ```bash
   npm run validate:legacy-mapping-registry -- --run-key=hospitalbooks-full-archive-YYYY-MM-DD
   ```
5. To compare source result-template rows against an earlier snapshot:
   ```bash
   npm run validate:legacy-mapping-registry -- --run-key=hospitalbooks-full-archive-YYYY-MM-DD --compare-run-key=hospitalbooks-full-archive-2026-12-10
   ```

The validator writes a JSON report under `tmp/`. It checks that each saved mapping's original service ID exists in the selected snapshot, that its source code has not changed, and that a mapped target still exists and is active. When a comparison run is supplied, it fingerprints the archived result-template rows for each mapped service and flags changes for review. It never auto-approves a changed source code or result template.

Exit codes: `0` means no detected mapping issues; `2` means the report found mapping or template changes that need review; `1` means the requested archive or validation could not be read.

## Important boundaries

- The archive process copies source data; it does not apply mappings to clinical results.
- Mapping validation is read-only and does not change mappings, catalogue records, historical results or operational HMS records.
- A template fingerprint change is a review flag, not proof that the clinical meaning changed.
- New HospitalBooks service IDs remain unmapped until reviewed and explicitly approved.
- Do not import or convert historical result values merely because the service-level mapping validates. Component/result conversion needs its own reviewed rules.
- Keep every archive run under a unique run key so prior snapshots remain available for comparison.
