# ARAL — Assisted Reviewer for Academic Learning

**ARAL** is a free, zero-login AI study reviewer web app. Students upload their own handouts, slides, notes, or past exams (`PDF`, `DOCX`, `PPTX`, `TXT`, `MD`) and turn them into interactive quizzes, flashcards, and printable PDF study sheets.

**Privacy & Accuracy:** ARAL generates questions and answers **strictly from your uploaded documents** (it never searches the internet for answers). It has **no accounts and no database**—uploaded files are deleted immediately after text extraction, and session data is cleared when you close the tab.

---

## How to Use ARAL

1. **Choose a Method:** Pick from 7 study formats:
   - Multiple Choice
   - Flashcards (flip cards + self-rating)
   - True or False
   - Identification
   - Fill in the Blanks
   - Short-Answer Questions
   - Mixed Examination
2. **Upload Your Files:** Upload up to 10 files (`4.0 MB` combined). If your file already contains exam questions, ARAL preserves those questions and choices verbatim and fills any extra items from your notes.
3. **Customize:** Choose **Practice Mode** (instant feedback + color-coded Question Navigator) or **Examination Mode** (answers locked until submission), select chapters to focus on, and set difficulty and question count (`35+` recommended).
4. **Generate:** ARAL parses your documents and builds your reviewer.
5. **Study:** Answer questions, track progress in the Question Navigator (`blue` = current, `green` = correct, `red` = incorrect), and click **Evaluate Answers** when done.
6. **Review & Save:** View your score, Topic Insights, Study Recommendations, and item-by-item explanations. You can **Retry Incorrect Questions** or click **Save as PDF** to export all parsed questions with highlighted answers and explanations.

---

## Tech Stack

| Layer | Technology | Role |
| :--- | :--- | :--- |
| **Backend** | Python 3.14, FastAPI, Pydantic v2, Jinja2 | REST API, schema validation, and HTML rendering |
| **Frontend** | Vanilla HTML5, CSS3, JavaScript | Zero-framework UI, Study workspace, and Print-to-PDF layout |
| **Document Parsing** | PyMuPDF, `python-docx`, `python-pptx` | Ephemeral `/tmp` extraction, magic-byte checks, scanned-PDF detection |
| **AI Engine** | Google Gemini Interactions API (`google-genai`) | `gemini-3.5-flash-lite` for fast parallel generation; `gemini-3.8-flash` for short-answer grading |
| **Security** | `cryptography` (AES-256-GCM), strict CSP, rate limiter | Stateless 4-hour encrypted session tokens (`store=False`, no DB) |
| **Hosting** | Vercel (Serverless Python) | Zero-config deployment via `main.py` |

---

## Project Structure

```text
ARAL/
├── main.py               # FastAPI app entry point & API routes
├── requirements.txt      # Production dependencies
├── requirements-dev.txt  # Local test dependencies (pytest, httpx)
├── .python-version       # Pinned Python 3.14 for Vercel
├── .env.example          # Environment variable template
├── aral/
│   ├── config.py         # Settings & domain exceptions
│   ├── schemas.py        # Pydantic models & answer-stripping helpers
│   ├── security.py       # AES-256-GCM stateless session tokens
│   ├── extractor.py      # /tmp file extraction (PDF, DOCX, PPTX, TXT, MD)
│   ├── gemini_service.py # Document-only Gemini generation & grading
│   ├── evaluator.py      # Scoring, topic breakdown, & study recommendations
│   └── exporter.py       # Export helpers
├── templates/
│   └── index.html        # Main single-page workspace
├── public/
│   ├── favicon.svg       # App icon & navbar logo
│   ├── css/app.css       # Dark-mode styling & print layout
│   └── js/app.js         # Client state & UI logic
└── tests/                # Unit & API tests
```

---

## API Routes

| Route | Purpose |
| :--- | :--- |
| `GET /` | Serve the web app (`templates/index.html`) |
| `GET /api/health` | Server & config health check (no secrets exposed) |
| `POST /api/extract` | Extract text & detect chapters from uploaded files (`<= 4.0 MB`) |
| `POST /api/generate` | Generate reviewer items and seal answers in an encrypted token |
| `POST /api/flashcards/reveal` | Reveal one flashcard answer & explanation |
| `POST /api/quiz/check-answer` | Check one objective answer in Practice Mode (`403` in Exam Mode) |
| `POST /api/short-answer/evaluate` | Grade one short-answer response in Practice Mode |
| `POST /api/quiz/submit` | Grade all answers and compute Topic Insights |
| `POST /api/quiz/retry-incorrect` | Start a Practice Mode retry session for missed questions |
| `POST /api/session/clear` | Clear the active session |

---

## Local Development Setup

### 1. Prerequisites
- Python **3.12–3.15** (`3.14` recommended)
- A Google Gemini API key from [Google AI Studio](https://aistudio.google.com/)

### 2. Install Dependencies
```bash
python -m venv .venv
# Windows PowerShell:
.venv\Scripts\activate
# macOS / Linux:
source .venv/bin/activate

pip install -r requirements.txt -r requirements-dev.txt
```

### 3. Configure Environment Variables
Copy `.env.example` to `.env` (never commit `.env`):
```bash
cp .env.example .env
```
Generate a random `SESSION_ENCRYPTION_KEY`:
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```
Set your `.env` values:
```env
GEMINI_API_KEY=your_actual_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
SESSION_ENCRYPTION_KEY=your_generated_random_secret_key
SESSION_TTL_SECONDS=14400
```

### 4. Run Tests & Start Server
```bash
pytest -v
uvicorn main:app --reload --port 8000
```
Open `http://127.0.0.1:8000`.

---

## Deploying to Vercel

ARAL uses Vercel's zero-config FastAPI detection (`app = FastAPI()` in `main.py` and `.python-version` = `3.14`).

1. Push the repository to GitHub (confirm `.env` is ignored).
2. Import the repository in [vercel.com/dashboard](https://vercel.com/dashboard).
3. Add these **Environment Variables** in **Project Settings**:
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` (`gemini-3.5-flash-lite`)
   - `SESSION_ENCRYPTION_KEY` (32+ char random string)
4. Deploy and check `/api/health` to confirm `"gemini_configured": true` and `"session_key_configured": true`.

---

## Troubleshooting

- **`Upload exceeds 4.0 MB limit` (HTTP 413):** Vercel limits request bodies to 4.5 MB, so ARAL caps combined uploads at 4.0 MB. Split large PDFs or upload selected chapters.
- **`Image-only or scanned PDF` error:** PyMuPDF reads embedded text only. Run OCR on scanned PDFs before uploading.
- **`Session expired or invalid` (HTTP 401):** Encrypted session tokens expire after 4 hours (`SESSION_TTL_SECONDS=14400`). Generate a new reviewer to start a fresh session.
- **Configuration error (HTTP 503):** Verify `GEMINI_API_KEY`, `GEMINI_MODEL`, and `SESSION_ENCRYPTION_KEY` are set in Vercel Environment Variables, then redeploy.
