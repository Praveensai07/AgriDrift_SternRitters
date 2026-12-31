# syntax=docker/dockerfile:1

FROM node:20-slim AS frontend-build

WORKDIR /frontend
COPY unified_app/frontend/package*.json ./
RUN npm ci
COPY unified_app/frontend/ ./
RUN npm run build

FROM python:3.11-slim

WORKDIR /app
COPY unified_app/backend/requirements.txt requirements.txt
RUN pip install --no-cache-dir -r requirements.txt
COPY unified_app/backend/ ./
COPY WeedyRice_Model_Release/ ./WeedyRice_Model_Release/
COPY --from=frontend-build /frontend/dist ./static_dist
RUN python -m spray_planner.train_model

EXPOSE 8000
CMD ["sh", "-c", "uvicorn main:app --host 0.0.0.0 --port ${PORT:-8000}"]