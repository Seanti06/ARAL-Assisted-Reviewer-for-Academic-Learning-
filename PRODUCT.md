# Product Overview

<!-- impeccable:product-schema 1 -->

## Platform
Web application

## Tech Stack
FastAPI (Python 3.14 on Vercel serverless; compatible with Python 3.12–3.15) + Jinja2 + plain HTML, CSS, and JavaScript. Static files live in `public/`. Sessions are stored in encrypted browser tokens (AES-256-GCM) with no database, no React/Next.js, and no Streamlit.

## Target Users
Students and self-learners who want to upload lecture notes, slides, and readings (`PDF`, `DOCX`, `PPTX`, `TXT`, `MD`) to generate practice quizzes or mock exams—without creating an account or bringing their own API key.

## Product Purpose
Turn raw study materials into structured, interactive reviewers with automatic grading, topic-by-topic progress insights, AI explanations, and printable/downloadable study sheets. Questions span a range of thinking skills—from basic recall and understanding to applying concepts and creating practical solutions.

## What Makes It Different
- **Zero login, zero database:** No sign-up required and no student files stored on a server.
- **Tamper-resistant Exam Mode:** Answer keys are kept inside encrypted session tokens rather than plain browser memory, so students can't inspect answers before submitting.
- **Beyond multiple choice:** Supports open-ended, practical, and short-answer tasks graded by AI instead of forcing every topic into multiple-choice questions.

## User Flow
Linear 6-step workflow:
`Method Selection → Document Upload (<= 4 MB total) → Customize Reviewer → Generate → Study → Results & Export`

## Technical Constraints
- Runs on Vercel Serverless Functions (4.5 MB request size limit, temporary `/tmp` file reading only, `store=False` on Gemini API calls so prompts are not retained).
- Browser only holds an opaque encrypted session token and draft answers in `sessionStorage`.

## Capabilities
- **7 study formats:** Multiple Choice (4 options), Flashcards, True or False, Identification, Fill in the Blanks, Short Answer, and Mixed Examination.
- **2 study modes:** Exam Mode (answers locked until submission) and Practice Mode (instant checking and AI feedback).
- **Scanned PDF detection:** Detects image-only PDFs and warns the user to run OCR first.
- **Exports:** Downloadable `.docx`, Markdown (`.md`), and Print-to-PDF study sheets.

## Core Principles
1. **Method before material:** Students pick how they want to study first so uploading and configuring stay focused.
2. **Fair Exam Mode:** Never expose answer keys to the browser before submission or flashcard reveal.
3. **Real understanding over trick questions:** Match questions to the actual thinking skill needed (recall, comprehension, application, analysis, evaluation, or creation).
4. **Zero-friction privacy:** No accounts, no login walls, and no permanent storage of student documents.
