<div align="center">

# Spinalytics

### Read the spine, level by level.

Explainable spinal-measurement analysis and vertebral anomaly localization, built entirely on **synthetic data**.

![Python](https://img.shields.io/badge/Python-3.12-3776AB?logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-backend-009688?logo=fastapi&logoColor=white)
![React](https://img.shields.io/badge/React-19-61DAFB?logo=react&logoColor=black)
![TypeScript](https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white)
![Three.js](https://img.shields.io/badge/3D-Three.js-000000?logo=threedotjs&logoColor=white)
![Data](https://img.shields.io/badge/data-100%25%20synthetic-7fb5a3)
![Status](https://img.shields.io/badge/not%20a%20medical%20device-e07a5f)

<br />

<img src="docs/screenshots/01-landing.png" alt="Spinalytics landing page with the scroll-driven 3D spine" width="900" />

</div>

> **Educational and research prototype. Not a medical device.** The reference, the model and every sample case come from a random generator. Nothing here says anything about real people, and nothing is a diagnosis.

---

## What it does

Give it spinal measurements and it compares **every vertebra, disc and regional angle** with a reference, marks the levels that stand out on a 3D spine and in a table, adds a separate whole-pattern model score, and says plainly when it cannot answer.

| | |
|---|---|
| **Four ways in** | A sample case, a CSV file, typed values, or **two images**: a spine MRI and a clinical report |
| **204 measurements** | 22 vertebrae, 23 discs and 3 regional angles, each with difference, percentage, z-score, percentile and a green / orange / red status |
| **Two independent opinions** | A transparent statistical comparison and a calibrated model, shown side by side. If they disagree, the page says so |
| **Honest abstention** | Missing or unusual input gives "cannot answer", never a confident-looking guess |
| **Explained in place** | A linked 3D spine and table: click any level and see what is typical there and how this spine differs |
| **Optional AI assistant** | Explains a result in words, strictly scoped to spinal anatomy and the result on screen |

## Screenshots

### Bring an MRI and a report; the engine measures the pixels

The spine picture is measured by a **deterministic engine, with no AI in any number**. A clinical report's written details (age, lifting, injury) can be read by an optional AI step. Review everything, then analyse.

<img src="docs/screenshots/03-scan-measured.png" alt="Scan and report input: an MRI sheet measured to 204 of 204 values" width="900" />

### A clear overall answer, with the reasoning on the page

<img src="docs/screenshots/04-result-overview.png" alt="Result page: overall verdict, counts and the linked 3D spine" width="900" />

### Your own scan, marked green, orange and red

The outlines the engine measured are coloured by the comparison. Status never relies on colour alone: each flag also carries a symbol.

<img src="docs/screenshots/05-scan-marked.png" alt="The user's MRI with each vertebra marked green, orange or red" width="900" />

### Every comparison in one table

<img src="docs/screenshots/06-findings-table.png" alt="Findings table sorted by how far each level departs from the reference" width="900" />

### Light theme and phones

<table>
  <tr>
    <td width="62%"><img src="docs/screenshots/07-result-light.png" alt="Result page in the light theme" /></td>
    <td width="19%"><img src="docs/screenshots/08-mobile-landing.png" alt="Landing page on a phone" /></td>
    <td width="19%"><img src="docs/screenshots/09-mobile-input.png" alt="Input page on a phone" /></td>
  </tr>
</table>

### The synthetic scans and reports the app reads

The pictures below are generated from the sample cases' own numbers, in the style of a technician's MRI sheet and a clinical report. They are in [`project_report_images/`](project_report_images/) and can be dropped straight into the **Scan and report** tab.

<table>
  <tr>
    <td><img src="project_report_images/1_mri_scan_sheet_case_A_typical.png" alt="MRI sheet, case A" /></td>
    <td><img src="project_report_images/2_clinical_report_case_A_typical.png" alt="Clinical report, case A" /></td>
  </tr>
  <tr>
    <td align="center"><sub>MRI sheet, typical-looking spine</sub></td>
    <td align="center"><sub>Its clinical report</sub></td>
  </tr>
  <tr>
    <td><img src="project_report_images/3_mri_scan_sheet_case_B_one_vertebra_stands_out.png" alt="MRI sheet, case B" /></td>
    <td><img src="project_report_images/5_clinical_report_with_scan_inside_case_C.png" alt="Clinical report with the scan inside, case C" /></td>
  </tr>
  <tr>
    <td align="center"><sub>MRI sheet, one vertebra stands out</sub></td>
    <td align="center"><sub>One report page with the scan inside it</sub></td>
  </tr>
</table>

---

## How it works

```
 sample / CSV / typed values ──────────────────────────────┐
                                                           ▼
 MRI image ──► measurement engine (pixels → 204 values) ─► review ─► statistical comparison ─┐
 (ruler gives the scale, no AI)                              ▲                               ├─► result:
 report image ─► optional Gemini reader (text only) ─────────┘       calibrated model ───────┘   table, 3D, scan
```

- **Measurement engine** (`backend/app/imaging/engine.py`): finds the viewports, calibrates from the 1 cm ruler, locates 24 vertebral bodies, fits the four corners of each to sub-pixel accuracy and derives heights, widths, depths, disc heights and angles. No ruler means no numbers; it never guesses a scale. On the committed synthetic images lengths are within about 0.25 mm and angles within about 0.5° on average. Details and limits are in [`docs/IMAGE_INPUT.md`](docs/IMAGE_INPUT.md).
- **Statistical comparison**: each value against a healthy-like reference group (matched by sex where relevant), with z-score, percentile and a status. Thresholds are demonstration values.
- **Model**: a calibrated classifier that abstains on incomplete or out-of-distribution input, with an occlusion-based explanation of which levels drove its score.
- **Assistant** (optional): Gemini `gemini-3.5-flash-lite`, behind a scope gate. The key lives only on the server.

## What is in the box

| Part | What it does |
|---|---|
| `backend/` | FastAPI service: validation, statistical comparison, calibrated model with abstention and explanation, image measurement engine, report reader, sample cases, assistant route |
| `frontend/` | React + TypeScript + Vite + Tailwind: landing page with a scroll-driven 3D spine, four input routes with a review step, results with table, charts and a linked 3D view, printable report |
| `backend/scripts/` | Reproducible data pipeline: dataset generator, validation gate, splits, reference distributions, calibration, model training |
| `docs/` | Data generation, data dictionary, model card, image input, assistant design, third-party licences |
| `project_report_images/` | Synthetic MRI sheets and clinical reports for demonstrating the image input |
| `PLAYBOOK.md` | The phase-by-phase build plan with test tables and completion checkpoints |

## Run it locally

Requirements: Python 3.12, Node 22 or newer.

```bash
# backend (from the repository root)
cd backend
python -m venv .venv
.venv/Scripts/python -m pip install -r requirements-dev.txt      # macOS/Linux: .venv/bin/python
.venv/Scripts/python -m uvicorn app.main:app --port 8000

# frontend (second terminal)
cd frontend
npm install
npm run dev                                                       # http://localhost:5173
```

The trained model and reference are committed, so the app runs without regenerating anything. The optional AI features (report reading and the assistant) need a Gemini key: copy `.env.example` to `.env` in the repository root and fill in `GEMINI_API_KEY`. `.env` is git-ignored. Without a key those buttons are replaced by a note and everything else, including measuring a scan, works.

> On Windows, open the API at `127.0.0.1`, not `localhost`.

<details>
<summary><b>Regenerate the data and artifacts</b></summary>

The dataset (50,000 synthetic rows, 221 columns) is not stored in Git; the generator is. From `backend/`:

```bash
.venv/Scripts/python scripts/generate_dataset.py          # data/spinalytics_dataset.csv (identical every time)
.venv/Scripts/python scripts/validate_dataset.py          # 12 quality checks; exits non-zero on failure
.venv/Scripts/python scripts/make_splits.py               # fixed 70/15/15 stratified split
.venv/Scripts/python scripts/build_reference.py           # healthy-like reference distributions
.venv/Scripts/python scripts/calibrate_overall_rule.py    # overall rule limits, from validation rows only
.venv/Scripts/python scripts/train_model.py               # model, metrics and docs/MODEL_CARD.md
```

Details are in `docs/DATA_GENERATION.md` and `docs/DATA_DICTIONARY.md`.
</details>

## Test it

```bash
# backend: needs the dataset and splits from the first three commands above
cd backend && .venv/Scripts/python -m pytest -q

# frontend unit tests, then end-to-end and accessibility checks in a real browser
cd frontend
npm run test:unit
npx playwright install chromium        # once; or set PW_CHANNEL=chrome to use an installed Chrome
npm run e2e                            # starts the API and the built app itself
npm run test:all                       # unit + e2e
```

The end-to-end suite includes automated accessibility checks (axe) on the main pages and the scan flow.

## Deploy

- **Backend (Render, free tier):** `render.yaml` describes the service. Create a Blueprint from the repository, then set `GEMINI_API_KEY` (secret) and `ALLOWED_ORIGINS` (the Vercel address) in the dashboard. The first request after idle takes up to a minute; the app shows a "waking the server" message.
- **Frontend (Vercel):** import the repository with root directory `frontend`, framework Vite, and set `VITE_API_BASE_URL` to the Render address. `frontend/vercel.json` makes deep links work.

The key is never added to the frontend or to Vercel. Live site: _added after the first deployment_.

## Honest limits

- All data are synthetic. Thresholds (z up to 2 within reference, 2 to 3.5 review, above 3.5 larger deviation) are demonstration values, not clinical cut-offs.
- The model score is not the probability of disease. The model abstains when measurements are missing or unlike anything it learned from.
- The image engine is built for **synthetic images in this style** (T2-like sheet, 1 cm ruler, 24 bodies per view). It does not read real clinical MRI, which would need a trained segmentation model and validation on real scans.
- C1 and C2 are drawn but not measured.
- Results are session-only: nothing is stored on the server or in browser storage. Uploaded images are not stored; a report image goes to Gemini only if AI reading is on.
- The assistant's topic gate is rule-based and imperfect by design; see `docs/AI_ASSISTANT.md`.

Fonts (Fraunces, IBM Plex) and libraries are listed with their licences in `docs/THIRD_PARTY.md`.
