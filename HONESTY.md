# HONESTY.md

## What existed before the hackathon
- General background research only: the prevalence of anemia and related conditions in elderly populations, and the healthcare context in Hong Kong / the Greater Bay Area (aging society, screening gaps). No code, no models, no designs existed before the event.

## What was built during the hackathon
Everything else was built here, during the hackathon:
- The full backend (FastAPI): the prediction API, calibration endpoint, lab-report analysis, follow-up Q&A, and action-plan generation.
- The conjunctiva → hemoglobin model: feature extraction (14 color features), the random-forest regression, the cross-dataset evaluation, the explainability (per-prediction Shapley), and the quality gate.
- The full frontend (React): the care-home dashboard, the screening flow, camera capture with conjunctiva ROI handling, calibration UI, the explainability visualization, lab-report view, and the care plan.

## Pre-existing assets, libraries, and data we used
- Public datasets we did NOT create: we trained the model on the Eyes-defy-anemia dataset (Italian + Indian conjunctiva images with lab hemoglobin), and used CP-AnemiC (Ghana) as an out-of-domain stress-test set. We did not collect these.
- Standard open-source libraries (FastAPI, scikit-learn, React, Vite, pdf.js, etc.) and a pretrained ImageNet ResNet-50 (used frozen, only for a comparison arm — not the shipped model).
- The OpenAI API (used for lab-report reading, Q&A, and action-plan text generation).

## What is fully functional (real, not faked)
- The conjunctiva → hemoglobin prediction: a real random-forest model we trained, called live via the API on the photo the user takes. The displayed hemoglobin estimate, verdict, and Shapley explanation are real model outputs.
- Personal calibration: real — it blends the entered device hemoglobin reading with the camera estimate.
- Lab-report analysis, Q&A, and action-plan generation: real live OpenAI calls on the uploaded/entered data; the care-home meal data is fetched live.

## What is mocked, simulated, or unfinished (disclosed)
- **The finger-prick device reading is entered manually.** We do not integrate with the AllTest hardware; the nurse types the value the meter shows. The calibration math on that value is real.
- **The resident roster and their past records are mock/demo data.** The residents (names, rooms, statuses), their saved past screenings, lab results, and hemoglobin trend charts in the "Results" view are hardcoded demo fixtures, not stored real data. There is no persistence/database — state is session-only.
- **The action-plan "signals"** (e.g. mobility level, sleep note) are hardcoded demo values, not pulled from real care-home systems.
- **Model accuracy is preliminary.** It was trained on non-elderly, non-East-Asian public data. Any validation samples we collected at the event are a small, preliminary held-out check, NOT a powered clinical accuracy claim. This is a screening tool, not a diagnostic, and is not clinically validated.
- **Lab-report digit extraction can occasionally misread values** (an LLM OCR limitation); we added safeguards but it is not guaranteed.
- **The booking/scheduling step** records a selection in-app; it does not connect to a real lab or calendar system.
