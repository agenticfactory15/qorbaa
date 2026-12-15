"""Build-time only: fetch the OCR models into the image, so the service never needs the internet at run time."""
from rapidocr import EngineType, LangRec, ModelType, OCRVersion, RapidOCR

E, V = EngineType.ONNXRUNTIME, OCRVersion.PPOCRV5
REC = {"Rec.engine_type": E, "Rec.ocr_version": V, "Rec.lang_type": LangRec.ARABIC, "Rec.model_type": ModelType.MOBILE}
RapidOCR(params={"Global.use_det": False, "Global.use_cls": False, **REC})
RapidOCR(params={"Det.engine_type": E, "Det.ocr_version": V, "Det.model_type": ModelType.MOBILE, "Global.use_cls": False, **REC})
print("OCR models cached")
