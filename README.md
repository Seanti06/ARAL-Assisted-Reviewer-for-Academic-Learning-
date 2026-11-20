# ARAL — AI-Powered Study Reviewer (Vercel Native Python)

**ARAL** is a zero-login, serverless AI study reviewer built specifically for **Vercel's native Python 3.14 runtime** (compatible with Python 3.12–3.15) using **FastAPI**, **Pydantic v2**, **Jinja2**, **Vanilla HTML/CSS/JS**, and the **Google Gemini Interactions API** (`google-genai`).

Students upload lecture materials (PDF, DOCX, PPTX, TXT, MD), choose a reviewing method, customize difficulty and **Revised Bloom's Taxonomy (2001)** coverage, study in Exam or Practice mode, view cognitive × knowledge analytics, and export study materials offline — with **no student accounts, no login gates, and no persistent server storage**.

---

## Core Features

1. **7 Reviewing Methods (Selected Before Upload):** Multiple Choice (strictly 4 options), Flashcards (3D flip + active recall), True or False, Identification, Fill in the Blanks, Short Answer, and Mixed Examination.
2. **Revised Bloom's Taxonomy (2001):**
   - Classifies every question across all **6 Cognitive Levels** (`Remember`, `Understand`, `Apply`, `Analyze`, `Evaluate`, `Create`) and **4 Knowledge Dimensions** (`Factual`, `Conceptual`, `Procedural`, `Metacognitive`) by *actual cognitive skill required*, not naive keyword matching.
   - **Authentic Create-Level Assessment:** `Create` items generate practical design tasks, proposals, and scenario-based outputs graded against clear rubric criteria instead of forcing synthesis into multiple choice.
3. **Chapter & Topic Identification:** Automatically detects sections from headings/slides and tags every generated item with `chapter` and `topic`.
4. **Exam Mode vs. Practice Mode:**
   - **Exam Mode:** Answer keys and explanations are stripped from frontend payloads and sealed inside an expiring **AES-256-GCM** encrypted session token; `/api/quiz/check-answer` and premature answer exports return HTTP `403`.
   - **Practice Mode:** Instant answer verification and live AI rubric evaluation per question.
5. **Multi-Document Extraction & OCR Guard:** Extracts up to **4.0 MB** combined uploads in ephemeral `/tmp` files (deleted immediately after parsing) and detects **image-only / scanned PDFs** to notify users when OCR is required.
6. **Performance Analytics & Exports:** Score & mastery band summary, 6×4 Bloom × Knowledge matrix, topic strengths/weaknesses, AI explanations, and in-memory exports to **DOCX**, **Markdown**, and **Print / Save as PDF**.
7. **Responsive Light & Dark Themes:** Desktop, tablet, and mobile layouts with keyboard shortcuts and accessible controls.

---

## Project Architecture

```text
ARAL/
├── main.py                  # FastAPI `app` entry point (Vercel zero-config detection)
├── requirements.txt         # Production dependencies only
├── requirements-dev.txt     # Local test dependencies (pytest, httpx)
├── .python-version          # Pinned Python 3.14 runtime (newest Vercel-supported)
├── .env.example             # Environment variable template
├── aral/
│   ├── config.py            # Environment settings & typed domain exceptions
│   ├── schemas.py           # Pydantic v2 models & answer-stripping helpers
│   ├── security.py          # zlib + AES-256-GCM stateless expiring session tokens
│   ├── extractor.py         # /tmp extraction (PyMuPDF, python-docx, python-pptx, TXT/MD)
│   ├── gemini_service.py    # Google Gemini Interactions API structured JSON generation & grading
│   ├── evaluator.py         # Objective grading & 6x4 Bloom's Taxonomy analytics
│   └── exporter.py          # In-memory DOCX and Markdown export builders
├── templates/
│   └── index.html           # Jinja2 responsive study workspace
├── public/
│   ├── favicon.svg          # App icon (Edge CDN on Vercel)
│   ├── css/app.css          # Design system, light/dark themes, 3D flashcard & @media print
│   └── js/app.js            # Vanilla JS frontend & sessionStorage state
└── tests/
    ├── test_security.py
    ├── test_extractor.py
    ├── test_evaluator.py
    └── test_api.py
```

### API Endpoints

| Method & Route | Purpose |
|---|---|
| `GET /` | Main application interface (`templates/index.html`) |
| `GET /api/health` | Configuration & health check (no secrets exposed) |
| `POST /api/extract` | Extract text & detect chapters from uploaded documents (<= 4 MB combined) |
| `POST /api/generate` | Generate reviewer items via Gemini and seal answers in AES-GCM token |
| `POST /api/flashcards/reveal` | Decrypt session token & reveal one flashcard answer and explanation |
| `POST /api/quiz/check-answer` | Practice-mode single objective answer check (`403` in Exam mode) |
| `POST /api/short-answer/evaluate` | Practice-mode AI rubric evaluation for short-answer / Create tasks |
| `POST /api/quiz/submit` | Grade objective + batched short-answer/Create responses and compute analytics |
| `POST /api/export` | Download `.docx` or `.md` reviewer (blocks unreleased Exam answers with `403`) |
| `POST /api/session/clear` | Clear reviewing session cleanly (`Cache-Control: no-store`) |

---

## Local Development Setup

### 1. Prerequisites
- Python **3.12–3.15** (`3.14` is pinned in `.python-version` as the newest Vercel-supported runtime)
- A Google Gemini API key from [Google AI Studio](https://aistudio.google.com/)

### 2. Install Dependencies

Using `uv` (recommended):
```bash
uv venv .venv --python 3.14
# Windows PowerShell:
.venv\Scripts\activate
# macOS/Linux:
source .venv/bin/activate

uv pip install -r requirements.txt -r requirements-dev.txt
```

Or using standard `venv` + `pip`:
```bash
python -m venv .venv
pip install -r requirements.txt -r requirements-dev.txt
```

### 3. Configure Local Environment Variables
Copy `.env.example` to `.env`:
```bash
cp .env.example .env
```

Generate a strong `SESSION_ENCRYPTION_KEY`:
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Update `.env` (never commit `.env` to GitHub):
```env
GEMINI_API_KEY=your_actual_gemini_api_key
GEMINI_MODEL=gemini-4-hydrogen
SESSION_ENCRYPTION_KEY=your_generated_random_secret_key
SESSION_TTL_SECONDS=14400
```

### 4. Run Tests & Local Server
```bash
pytest -v
uvicorn main:app --reload --port 8000
```
Open `http://localhost:8000`.

---

## Vercel Deployment Guide (GitHub Integration)

ARAL uses Vercel's **zero-configuration FastAPI detection** (`app = FastAPI()` in `main.py`, `.python-version` = `3.14`, static assets in `public/`, and templates in `templates/`). No `vercel.json` is needed.

1. **Create a GitHub repository:** Create a new repository on GitHub (public or private).
2. **Upload the complete project source code:** Push all project files (`main.py`, `aral/`, `templates/`, `public/`, `requirements.txt`, `.python-version`, `README.md`, etc.) — verify `.env` is ignored and NOT pushed.
   ```bash
   git init
   git add .
   git commit -m "Initial ARAL Vercel FastAPI release"
   git branch -M main
   git remote add origin https://github.com/<your-username>/<your-repo>.git
   git push -u origin main
   ```
3. **Open the Vercel dashboard:** Log in to [vercel.com/dashboard](https://vercel.com/dashboard).
4. **Select Add New Project:** Click **Add New...** → **Project**.
5. **Import the GitHub repository:** Select your ARAL repository from the list and click **Import**.
6. **Allow Vercel to detect the FastAPI application:** Confirm Framework Preset is detected as **FastAPI** (or leave default root directory `./` without custom build commands).
7. **Configure Environment Variables in Vercel Project Settings:**
   Before clicking Deploy (or later under **Settings → Environment Variables** for Production, Preview, and Development), add:
   - `GEMINI_API_KEY` — Your Google Gemini API key
   - `GEMINI_MODEL` — `gemini-4-hydrogen`
   - `SESSION_ENCRYPTION_KEY` — A random string of at least 32 characters (e.g. from `secrets.token_urlsafe(32)`)
8. **Deploy the application:** Click **Deploy** and wait for the Python 3.14 build to finish.
9. **Test the public Vercel deployment URL:** Open your `https://<project>.vercel.app` URL, check `/api/health` shows `"gemini_configured": true` and `"session_key_configured": true`, then upload a sample note and complete a review session.
10. **Verify anonymous access:** Open the public URL in an incognito/private browser window and confirm students can upload materials, generate reviewers, study, and view analytics with **no login or API key prompt**.

---

## Troubleshooting

- **`Upload exceeds 4.0 MB limit` (HTTP 413):** Vercel Serverless Functions enforce a strict 4.5 MB request body cap. ARAL caps combined uploads at 4.0 MB to stay safely under that ceiling. Split oversized PDFs or upload selected chapters.
- **`Image-only or scanned PDF` warning:** PyMuPDF extracts embedded text only. If your PDF is scanned photos of pages, run OCR locally (or export text/slides) before uploading.
- **`GEMINI_API_KEY` or `SESSION_ENCRYPTION_KEY` error (HTTP 503):** Ensure all three environment variables (`GEMINI_API_KEY`, `GEMINI_MODEL`, `SESSION_ENCRYPTION_KEY`) are set in Vercel **Project Settings → Environment Variables**, and **redeploy** after adding/editing variables so new serverless instances pick them up.
- **`Session expired or invalid` (HTTP 401):** Session tokens are stateless AES-256-GCM encrypted tokens expiring after 4 hours (`SESSION_TTL_SECONDS=14400`), or invalidated if `SESSION_ENCRYPTION_KEY` changed between deployments. Click **Generate Reviewer** again to start a fresh session.
- **Gemini model or quota error (HTTP 502):** Verify `GEMINI_MODEL` is set to a valid current model such as `gemini-4-hydrogen` and check quota usage in Google AI Studio.
- **Serverless execution timeout on Vercel Hobby:** For large 30-question Mixed exams with short-answer/Create tasks, reduce question count (e.g., 10–15 items) or trim extracted chapters if running near free Hobby function duration limits.
