# Image input: scan and report

The **Scan and report** tab takes up to two images and turns them into the same 204 measurements the other input routes use. Everything after that (review, comparison, green / orange / red decision, 3D view) is unchanged.

| Image | What happens | Who does it |
| --- | --- | --- |
| Spine scan (an MRI viewer screenshot, or a report page with the scan pictures inside) | Every vertebra and disc is measured from the pixels. | The **measurement engine** on our server. No AI, no third party. |
| Clinical report (age, history, symptoms) | The written details fill the person form. | **Gemini** (`gemini-3.5-flash-lite`), only if the user leaves "Read the report text with AI" on. |

The two routes are separate so the numbers appear at once (about 1 to 2 seconds) and the AI step never blocks them: `POST /api/measure-image` and `POST /api/read-context`. Nothing is stored. A first image's values win over a second image's; typed values win over anything read from a report.

## What the engine does

`backend/app/imaging/engine.py`, using NumPy, SciPy and Pillow only.

1. **Find the views.** Large, dark, neutral rectangles are the viewports; a report page's text and header are ignored.
2. **Calibrate.** Each view has a cyan vertical ruler with a tick every 1 cm. The tick spacing, fitted over all ticks, gives pixels per millimetre. No ruler means no numbers: the engine never guesses a scale.
3. **Find 24 bodies (C2 to S1).** Bright, compact shapes are labelled as connected regions. Long thin bright shapes (spinal fluid, ribs) are rejected by their shape, coloured markers such as the red technologist arrows are masked out, and anything that does not sit on the line of the spine is dropped. The bodies are ordered top to bottom.
4. **Sagittal or coronal.** A sagittal view bends a lot from one end plate to the next (well over 60 degrees in total); a coronal view stays close to straight.
5. **Corners.** The four extreme points of each shape are a first guess. Then intensity profiles are sampled across each side, the 50 % crossing is found to a fraction of a pixel, a line is fitted per side, and the corners are the intersections. If one end plate points far away from its neighbours, a corner was misread, so the whole view is refused rather than reported.
6. **Numbers.** Front and back height, depth (sagittal); left and right height, width (coronal); disc height (between the midpoints of facing end plates); segmental angles (between superior end plates, lordosis positive, same sign convention in both views); regional angles C2 to C7, T1 to T12, L1 to S1.

Conventions: anterior is on the left of the sagittal view; the left of the coronal view is the patient's right (radiological convention). Values outside plausible limits are dropped with a note, never clamped.

## How accurate it is

Measured on the committed synthetic images against the numbers they were drawn from (`backend/tests/test_imaging.py`):

* lengths: mean error about 0.2 to 0.25 mm, worst about 0.65 mm
* angles: mean error about 0.3 to 0.5 degrees, worst about 2 degrees
* the overall decision is identical to the one from the true values in all three test images; one or two of the 48 levels per image sit right at a threshold and change colour
* JPEG copies down to quality 70 and a picture shrunk to 90 % give the same numbers, because the scale comes from the ruler
* a picture too small to resolve the thin gaps between the lowest lumbar vertebrae, or badly compressed, is refused with a message instead of producing doubtful numbers

## Limits (read this before judging it)

* It is built for **synthetic images in this style**: T2-like sheets with bright vertebral bodies, darker discs, a 1 cm ruler and 24 bodies in each view, drawn with soft tissue, spinal fluid, ribs and technologist arrows around them. It takes about 3 seconds per image. It does **not** read real clinical MRI, which would need a trained segmentation model and validation on real scans.
* A coronal view is needed for left and right height, width and coronal angles; with only a sagittal view those columns stay empty and the result says so.
* The sample images are drawn from the sample cases' own numbers, so the measured values can be checked against known values. That is a test of the engine, not evidence about real patients.
* The AI never produces a measurement from a picture. If a report prints a table of numbers, those values are read as written and used only where no picture was measured.
* The reference group, thresholds and colours are the synthetic, non-clinical ones described in the method page.

## Privacy

The engine runs on our server and the image is not stored. The report image goes to Google Gemini only when AI reading is on; the page says so before anything is sent. Avoid images that show a name or ID. Sample images are synthetic.
