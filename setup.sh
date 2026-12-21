#!/usr/bin/env bash
# One-time setup on macOS / Linux:  ./setup.sh
set -e
cd "$(dirname "$0")"
python3 -m pip install -r services/requirements.txt
(cd agent && npm install --no-audit --no-fund)
(cd ui && npm install --no-audit --no-fund)
python3 -m services.seed
python3 -m pip install -r rag/requirements.txt
command -v ollama >/dev/null && ollama pull nomic-embed-text
python3 -m rag.ingest
command -v ollama >/dev/null && ! ollama list | grep -q qwen2.5 && \
  echo "No Qwen model found. Pull one:  ollama pull qwen2.5:14b   (or qwen2.5:7b)"
echo "Setup done. Start with:  ./start-all.sh"
