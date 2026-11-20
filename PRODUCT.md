# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Stack

delegated: FastAPI (Python 3.14 native Vercel serverless runtime; compatible with 3.12–3.15) + Jinja2 + Vanilla HTML/CSS/JavaScript with `public/` static assets and stateless AES-256-GCM encrypted sessions. No Streamlit, no React/Next.js, no persistent database.

## Users

Anonymous students and self-learners uploading lecture notes, slides, and readings (PDF, DOCX, PPTX, TXT, MD) to generate targeted study reviewers and practice or exam sessions without creating accounts or entering API keys.

## Product Purpose

Turn raw study documents into structured, pedagogically sound interactive reviewers classified under Revised Bloom's Taxonomy (2001) across 6 cognitive levels and 4 knowledge dimensions, with automatic grading, mastery analytics, AI explanations, and offline study exports.

## Positioning

Zero-login, serverless-native AI study engine that keeps answer keys encrypted in stateless tokens outside client memory in Exam mode and evaluates genuine Create-level practical tasks rather than forcing every cognitive skill into multiple-choice items.

## Operating Context

- End-to-end linear workflow: Method Selection → Document Upload (<= 4 MB combined) → Configure Reviewer → Generate → Interactive Study → Results & Export.
- Serverless execution on Vercel Functions (4.5 MB request body ceiling, `/tmp` ephemeral extraction only, `store=False` on Gemini Interactions API).

## Capabilities and Constraints

- 7 reviewing methods: Multiple Choice (strictly 4 options), Flashcards, True or False, Identification, Fill in the Blanks, Short Answer, Mixed Examination.
- Exam Mode (answers locked until submission) and Practice Mode (immediate checking & AI rubric feedback).
- Detects scanned/image-only PDFs and warns users when OCR is required.
- Exports clean DOCX, Markdown, and Print-to-PDF study sheets.
- Browser holds opaque encrypted session token and draft state in `sessionStorage` only.

## Product Principles

1. **Method before material:** Students choose how they want to study first so upload and configuration stay purposeful.
2. **Academic integrity in Exam mode:** Never ship answer keys to the client before submission or flashcard reveal.
3. **Cognitive fidelity over surface verbs:** Classify Revised Bloom's Taxonomy by actual mental task required and reserve authentic practical tasks for Create-level items.
4. **Zero-friction anonymity:** Zero accounts, zero login gates, zero persistent student document storage.
