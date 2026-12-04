# ENA RDF-MCP Explorer

A neuro-symbolic bioinformatics workbench combining a local **Oxigraph** RDF knowledge graph (ENA microbiome data), a **FastMCP** SPARQL tool server, a **LangGraph + Ollama** ReAct agent, and a live split-screen **React + FastAPI** explorer that animates SPARQL graph traversals in real time.

## Prerequisites

- Python >= 3.12 with [`uv`](https://docs.astral.sh/uv/)
- Node.js >= 20 with `npm`
- Local [Ollama](https://ollama.com/) running at `http://localhost:11434` (e.g. `ollama pull qwen2.5:7b`)
- RDF dataset generated at `data/ena_microbio.ttl`

## Running the Web UI (FastAPI + React)

Start the backend and frontend in two separate terminals from the repository root:

### 1. Backend (FastAPI)

```bash
uv run uvicorn src.api.main:app --reload
```

The API listens on `http://localhost:8000` with endpoints:
- `GET /api/models` — local Ollama models
- `GET /api/graph?mode=schema|instance` — Oxigraph RDF graph (schema overview or bounded instance subgraph)
- `POST /api/chat` — SSE stream of LangGraph tool calls, SPARQL traversal steps, and final answer

### 2. Frontend (Vite + React)

```bash
cd frontend
npm install
npm run dev
```

Open `http://localhost:5173` in your browser.

## Existing CLI & Benchmark

```bash
# Interactive CLI agent
uv run python -m src.agent.cli

# Benchmark suite
uv run python -m src.agent.eval
```
