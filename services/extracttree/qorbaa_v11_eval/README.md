# Qorbaa V11 experimental tree importer

Python 3.12, trusted inputs only. Install using python -m pip install -r requirements.txt. Start with python app.py. Open the printed local address. Projects stay on disk. Review each lineage before exporting. The original and proposed parent/name can differ. Never use the scores as proof of identity.

The default review queue ranks the number of paths affected and warning types. The foreground pass rechecks late boxes, stacks and rotations. Page-local exemplars require three high-score matches. Connectivity is a symmetric shared-component check in a corridor along a candidate path. It flags gaps and intermediate labels for review and cannot establish paternity or independently reconstruct both directions. The legacy V10 geometric passes are retained as a baseline, including their known limitations. Heuristic root changes are reversible by editing links. New fields include rootReview, priorLink11, prior11, readings11, branch11, issues11, priority, affected. Exclusion from the user interface does not remove a record from raw evaluation.

Run python test11.py and python test_more11.py. Run python verify.py from this directory for an end-to-end synthetic upload/edit/export smoke test. It writes approved.ged in this directory.

Offline comparison from Trace10-results.zip (choose a fresh output folder):
python benchmark11.py --snapshot d-v10.json --reference d.ged --out eval-d
python benchmark11.py --snapshot extra-v10.json --out eval-extra

Fresh source (a separate experiment):
python benchmark11.py --source family.pdf --reference family.ged --out fresh-run

Reference files are read by the evaluator, not used as extraction inputs. Never infer accuracy from review counts. The hypothetical scenario tests accepting short trunk suggestions in isolation. It is not the automatic result. The supplied report uses saved OCR only. The datasets have been inspected during development, so their results do not estimate performance on unseen drawings. Keep evaluation snapshots private.

Arabic PP-OCRv5 mobile recognition ONNX and dictionary via vladadu / PaddleOCR (Apache 2.0). See APACHE-2.0.txt.
