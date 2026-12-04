# ARAL — Assisted Reviewer for Academic Learning

**ARAL** is a free, open-source AI study web app with no login required. Students upload their own lecture notes, slides, handouts, or past exams (`PDF`, `DOCX`, `PPTX`, `TXT`, `MD`) and turn them into interactive quizzes, flashcards, and printable study sheets.

## Why ARAL?

- **Built strictly from your files:** ARAL only uses the documents you upload to write questions and answers—it never searches the internet or makes up outside facts.
- **No accounts, no database:** There is no sign-up wall. Uploaded files are deleted right after text is extracted, and your study session is cleared when you close the tab.
- **Exam-safe by design:** In Examination Mode, answers stay encrypted on the server-issued session token so students can't peek at the answer key in browser DevTools before submitting.

---

## Features

- **7 Study Formats:**
  - Multiple Choice (4 options)
  - Flashcards (flip cards with self-rating)
  - True or False
  - Identification
  - Fill in the Blanks
  - Short-Answer Questions (AI-graded with feedback)
  - Mixed Examination (a mix of question types)
- **Two Study Modes:**
  - **Practice Mode:** Check each answer immediately and get instant explanations.
  - **Examination Mode:** Answers stay hidden until you submit the full quiz.
- **Smart Document Parsing:** Upload up to 10 files (`4.0 MB` total). If your file already has practice questions, ARAL keeps those questions and choices as-is and fills any remaining slots from your notes.
- **Chapter & Difficulty Controls:** Focus on specific detected chapters, pick a difficulty level, and choose how many questions to generate.
- **Results & Exports:** See your score, topic-by-topic breakdown, study recommendations, and item-by-item explanations. Retry missed questions or export your reviewer as **PDF** (via print), **DOCX**, or **Markdown**.

---

## Tech Stack

| Part | Built With | What It Does |
| :--- | :--- | :--- |
| **Backend** | Python 3.14, FastAPI, Pydantic, Jinja2 | Handles API requests, validates data, and serves the web page |
| **Frontend** | HTML, CSS, Vanilla JavaScript | Runs the 6-step study workspace and print-to-PDF layout with no build step |
| **File Reading** | `pypdf`, `python-docx`, `python-pptx` | Reads text from uploaded files in temporary storage and flags scanned PDFs |
| **AI** | Google Gemini (`google-genai`) | Generates questions from your notes and grades short-answer responses |
| **Security** | `cryptography` (AES-256-GCM) | Encrypts session data into a temporary 4-hour token so no database is needed |
| **Hosting** | Vercel (Serverless Python) | Deploys directly from `main.py` with zero extra config |

---

## Project Structure

```text
ARAL/
├── main.py                  # FastAPI app entry point and API routes
├── requirements.txt         # Production Python dependencies
├── requirements-dev.txt     # Local test dependencies (pytest, httpx)
├── .python-version          # Python version for Vercel (3.14)
├── .env.example             # Sample environment variables file
├── aral/
│   ├── config.py            # App settings, limits, and error types
│   ├── schemas.py           # Request/response data models and answer-hiding helpers
│   ├── security.py          # Encrypts and verifies temporary session tokens
│   ├── extractor.py         # Extracts text and chapters from PDF, DOCX, PPTX, TXT, MD
│   ├── gemini_service.py    # Calls Gemini to generate questions and grade short answers
│   ├── evaluator.py         # Calculates scores, topic breakdowns, and study tips
│   ├── exporter.py          # Builds downloadable DOCX and Markdown study sheets
│   └── feedback_mailer.py   # Sends optional anonymous user feedback via Resend or SMTP
├── templates/
│   └── index.html           # Single-page web app template
├── public/
│   ├── favicon.svg          # App icon and navbar logo
│   ├── css/app.css          # Paper-and-notebook styling and print-to-PDF layout
│   └── js/app.js            # Frontend state, step navigation, and quiz UI
└── tests/                   # Unit, API, and end-to-end tests
```

---

## API Endpoints

| Route | What It Does |
| :--- | :--- |
| `GET /` | Serves the web app (`templates/index.html`) |
| `GET /api/health` | Returns server status and whether required keys are configured (no secrets exposed) |
| `POST /api/extract` | Reads uploaded files (`<= 4.0 MB` total) and returns extracted text and detected chapters |
| `POST /api/generate` | Generates questions from the extracted text and returns an encrypted session token |
| `POST /api/flashcards/reveal` | Reveals the answer and explanation for one flashcard |
| `POST /api/quiz/check-answer` | Checks one objective answer in Practice Mode (blocked in Exam Mode) |
| `POST /api/short-answer/evaluate` | Uses AI to grade one short-answer response in Practice Mode |
| `POST /api/quiz/submit` | Grades all answers, computes topic insights, and returns explanations |
| `POST /api/export` | Exports the reviewer or results as a `.docx` or `.md` file |
| `POST /api/quiz/retry-incorrect` | Starts a Practice Mode session containing only the questions you missed |
| `POST /api/session/clear` | Clears the active session |
| `POST /api/feedback` | Forwards optional anonymous user feedback to the configured email |

---

## Local Development Setup

### 1. Prerequisites
- **Python 3.12–3.15** (`3.14` recommended)
- A **Google Gemini API key** from [Google AI Studio](https://aistudio.google.com/)

### 2. Clone and Install Dependencies
```bash
git clone <your-repo-url>
cd ARAL

python -m venv .venv

# Windows PowerShell:
.venv\Scripts\activate
# macOS / Linux:
source .venv/bin/activate

pip install -r requirements.txt -r requirements-dev.txt
```

### 3. Set Up Environment Variables
Copy `.env.example` to `.env` (never commit `.env` to Git):
```bash
# Windows PowerShell:
Copy-Item .env.example .env
# macOS / Linux:
cp .env.example .env
```

Generate a random secret key for `SESSION_ENCRYPTION_KEY`:
```bash
python -c "import secrets; print(secrets.token_urlsafe(32))"
```

Open `.env` and fill in your values:
```env
GEMINI_API_KEY=your_actual_gemini_api_key
GEMINI_MODEL=gemini-3.5-flash-lite
SESSION_ENCRYPTION_KEY=your_generated_random_secret_key
SESSION_TTL_SECONDS=14400
```

> **Optional (Feedback Email):** If you want the in-app feedback form to email you, also set `FEEDBACK_TO_EMAIL` along with either `RESEND_API_KEY` or `SMTP_USER` / `SMTP_PASS` in `.env`. See `.env.example` for the full list.

### 4. Run Tests and Start the App
```bash
pytest -v
uvicorn main:app --reload --port 8000
```
Then open [http://127.0.0.1:8000](http://127.0.0.1:8000) in your browser.

---

## Deploying to Vercel

ARAL works out of the box on Vercel (`main.py` exposes `app = FastAPI()` and `.python-version` pins Python `3.14`).

1. Push your repository to GitHub (make sure `.env` is not committed).
2. Import the project at [vercel.com/dashboard](https://vercel.com/dashboard).
3. In **Project Settings → Environment Variables**, add:
   - `GEMINI_API_KEY`
   - `GEMINI_MODEL` (`gemini-3.5-flash-lite`)
   - `SESSION_ENCRYPTION_KEY` (a 32+ character random string)
4. Deploy the project, then visit `/api/health` to confirm `"gemini_configured": true` and `"session_key_configured": true`.

---

## Common Issues

- **`Upload exceeds 4.0 MB limit` (HTTP 413):** Vercel limits incoming requests to 4.5 MB, so ARAL caps combined uploads at 4.0 MB. Split large PDFs or upload only the chapters you need.
- **`Image-only or scanned PDF` error:** ARAL reads selectable text only. If your PDF is made of scanned images, run OCR (text recognition) on it before uploading.
- **`Session expired or invalid` (HTTP 401):** Sessions expire after 4 hours (`SESSION_TTL_SECONDS=14400`). Generate a new reviewer to start a fresh session.
- **Configuration error (HTTP 503):** Make sure `GEMINI_API_KEY`, `GEMINI_MODEL`, and `SESSION_ENCRYPTION_KEY` are set in your `.env` file or Vercel Environment Variables, then restart or redeploy.
