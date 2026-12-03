# Changelog

All notable changes to MedScribe Lite / MedScribeAI will be documented in this file. See [CHANGES.md](CHANGES.md) for the current-to-target transition register toward the **ONLINE-ONLY** architecture.

## [1.0.0] - 2026-07-28

### Added
- **AI Clinical Safety Copilot**: Automated safety guardrails auditing clinical notes for diagnostic uncertainty and dosage risks.
- **Real-Time Drug Interaction Database**: Offline-capable checking engine for drug-drug interactions, drug-condition contraindications, and allergy conflicts.
- **HL7 FHIR R4 JSON Export**: Interoperable bundle generation (`Patient`, `Encounter`, `Condition`, `MedicationRequest`, `Composition`) with LOINC and ICD-10 codings.
- **Offline / Local Model Mode**: Zero-dependency browser-native clinical NLP extraction fallback engine with mode toggle switch in header.
- **Documentation Confidence Scoring**: Section-level completeness metrics with reasoning tooltips and missing information checklists.
- **Marketing Landing Page**: Standalone product landing page with hero positioning, pricing tiers, Bento grid product feature display, and CTA form.
- **Design Tokens**: Standardized CSS tokens for colors, typography, spacing, and micro-animations.
- **Automated Test Harness**: Comprehensive Vitest unit & component test suite (28 passing tests).
