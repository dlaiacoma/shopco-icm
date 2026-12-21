#!/usr/bin/env bash
# Starts the 4 Python services, the ICM agent and the UI. Ctrl+C stops everything.
set -e
cd "$(dirname "$0")"
# Uses Claude if ANTHROPIC_API_KEY is set, otherwise a local model at LOCAL_LLM_URL (default: Ollama).
trap 'kill 0' EXIT
python -m services.run_services &
sleep 2
(cd agent && npm start) &
python3 -m rag.server &
(cd ui && npm run dev) &
wait
