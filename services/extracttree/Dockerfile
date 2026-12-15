FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    PIP_NO_CACHE_DIR=1

RUN apt-get update && apt-get install -y --no-install-recommends \
    libglib2.0-0 libgomp1 \
    && rm -rf /var/lib/apt/lists/*

WORKDIR /app
COPY requirements.txt .
RUN pip install -r requirements.txt

COPY src ./src
COPY qorbaa_v11_eval ./qorbaa_v11_eval
COPY prefetch_models.py ./prefetch_models.py
RUN python3 prefetch_models.py
RUN mkdir -p /app/outputs

EXPOSE 8085
CMD ["uvicorn", "src.arabic_tree.webapp:app", "--host", "0.0.0.0", "--port", "8085", "--workers", "1"]
