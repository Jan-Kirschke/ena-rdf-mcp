import json
import os
import re
import sys
from typing import Any, Literal

import httpx
from fastapi import FastAPI, Query
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import StreamingResponse
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_ollama import ChatOllama
from langgraph.prebuilt import create_react_agent
from pydantic import BaseModel

from src.agent.cli import MODEL_NAME, SYSTEM_PROMPT
from src.mcp_server.server import DEFAULT_PREFIXES, _shorten, store

OLLAMA_BASE_URL = os.getenv("OLLAMA_BASE_URL", "http://localhost:11434")

CLASS_SUBTITLES: dict[str, str] = {
    "schema:Dataset": "Study",
    "schema:DataDownload": "Run",
    "prov:Activity": "Experiment",
    "obo:OBI_0100051": "Sample / Specimen",
    "obo:NCBITaxon": "NCBI Taxon",
}

app = FastAPI(title="ENA RDF-MCP Explorer API")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173", "http://127.0.0.1:5173"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


class ChatRequest(BaseModel):
    message: str
    model: str = MODEL_NAME


def _literal_value(term: Any) -> str:
    if term is None:
        return ""
    if hasattr(term, "value"):
        return str(term.value)
    return str(term).strip('"')


def _untyped_group(uri: str) -> str:
    short = _shorten(uri)
    if short.startswith("obo:NCBITaxon_"):
        return "obo:NCBITaxon"
    if ":" in short:
        prefix, local = short.split(":", 1)
        head = re.split(r"[_0-9]", local, maxsplit=1)[0]
        return f"{prefix}:{head}" if head else short
    return "UntypedResource"


def _build_schema_graph() -> dict[str, Any]:
    # Count instances per explicit rdf:type
    class_counts: dict[str, int] = {}
    for row in store.query("SELECT ?t (COUNT(DISTINCT ?s) AS ?c) WHERE { ?s a ?t } GROUP BY ?t"):
        class_counts[_shorten(str(row["t"]))] = int(_literal_value(row["c"]))

    # Find untyped URIs that appear as subjects (e.g. obo:NCBITaxon_*)
    untyped_subjects: dict[str, set[str]] = {}
    for row in store.query(
        "SELECT DISTINCT ?s WHERE { ?s ?p ?o . FILTER(isIRI(?s)) FILTER NOT EXISTS { ?s a ?t } }"
    ):
        uri = str(row["s"])
        untyped_subjects.setdefault(_untyped_group(uri), set()).add(uri)

    nodes_map: dict[str, dict[str, Any]] = {}
    edges_map: dict[str, dict[str, Any]] = {}

    query = """
    SELECT DISTINCT ?s ?sType ?p ?o ?oType WHERE {
      ?s ?p ?o .
      OPTIONAL { ?s a ?sType . }
      OPTIONAL { ?o a ?oType . }
      FILTER(?p != <http://www.w3.org/1999/02/22-rdf-syntax-ns#type>)
    }
    """
    for row in store.query(query):
        pred = _shorten(str(row["p"]))
        if row["sType"] is not None:
            src_id = _shorten(str(row["sType"]))
            src_kind = "class"
            src_count = class_counts.get(src_id, 0)
        else:
            src_id = _untyped_group(str(row["s"]))
            src_kind = "taxon"
            src_count = len(untyped_subjects.get(src_id, set()))

        nodes_map.setdefault(
            src_id,
            {
                "id": src_id,
                "label": src_id,
                "kind": src_kind,
                "subtitle": CLASS_SUBTITLES.get(src_id, "Resource"),
                "count": src_count,
            },
        )

        obj_term = row["o"]
        if row["oType"] is not None:
            tgt_id = _shorten(str(row["oType"]))
            nodes_map.setdefault(
                tgt_id,
                {
                    "id": tgt_id,
                    "label": tgt_id,
                    "kind": "class",
                    "subtitle": CLASS_SUBTITLES.get(tgt_id, "Class"),
                    "count": class_counts.get(tgt_id, 0),
                },
            )
        elif str(obj_term).startswith("<") and str(obj_term).endswith(">"):
            tgt_id = _untyped_group(str(obj_term))
            nodes_map.setdefault(
                tgt_id,
                {
                    "id": tgt_id,
                    "label": tgt_id,
                    "kind": "taxon",
                    "subtitle": CLASS_SUBTITLES.get(tgt_id, "Resource"),
                    "count": len(untyped_subjects.get(tgt_id, set())),
                },
            )
        else:
            tgt_id = f"literal:{pred}"
            nodes_map.setdefault(
                tgt_id,
                {
                    "id": tgt_id,
                    "label": pred.split(":", 1)[-1],
                    "kind": "literal",
                    "subtitle": "Literal",
                },
            )

        edge_id = f"{src_id}--{pred}--{tgt_id}"
        edges_map.setdefault(
            edge_id,
            {
                "id": edge_id,
                "source": src_id,
                "target": tgt_id,
                "label": pred,
                "predicate": pred,
            },
        )

    return {
        "mode": "schema",
        "nodes": sorted(nodes_map.values(), key=lambda n: (n["kind"], n["id"])),
        "edges": sorted(edges_map.values(), key=lambda e: e["id"]),
    }


def _build_instance_graph(max_runs: int = 6) -> dict[str, Any]:
    # Pick a bounded, diverse set of complete chains across organisms/studies/platforms
    chain_query = """
    PREFIX schema: <https://schema.org/>
    PREFIX prov: <http://www.w3.org/ns/prov#>
    PREFIX obo: <http://purl.obolibrary.org/obo/>
    PREFIX ena_ont: <https://example.org/ena-ontology#>
    PREFIX dcterms: <http://purl.org/dc/terms/>
    PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
    SELECT ?run ?exp ?sample ?study ?taxon ?taxLabel ?platform ?strategy ?loc ?date ?title WHERE {
      ?run a schema:DataDownload ;
           prov:wasGeneratedBy ?exp .
      ?exp a prov:Activity ;
           prov:used ?sample .
      OPTIONAL { ?exp ena_ont:instrumentPlatform ?platform . }
      OPTIONAL { ?exp ena_ont:libraryStrategy ?strategy . }
      ?sample a obo:OBI_0100051 .
      OPTIONAL { ?sample ena_ont:hasTaxon ?taxon . OPTIONAL { ?taxon rdfs:label ?taxLabel . } }
      OPTIONAL { ?sample schema:contentLocation ?loc . }
      OPTIONAL { ?sample dcterms:date ?date . }
      OPTIONAL {
        ?study a schema:Dataset ;
               schema:hasPart ?sample .
        OPTIONAL { ?study dcterms:title ?title . }
      }
    }
    """
    rows = list(store.query(chain_query))
    selected = []
    seen_taxa: set[str] = set()
    seen_runs: set[str] = set()

    # First pass: maximize distinct organisms/platforms
    for row in rows:
        run_id = _shorten(str(row["run"]))
        tax_key = str(row["taxon"]) if row["taxon"] else ""
        if run_id in seen_runs:
            continue
        if tax_key and tax_key not in seen_taxa:
            seen_taxa.add(tax_key)
            seen_runs.add(run_id)
            selected.append(row)
            if len(selected) >= max_runs:
                break

    # Fill up to max_runs if fewer distinct taxa exist
    if len(selected) < max_runs:
        for row in rows:
            run_id = _shorten(str(row["run"]))
            if run_id in seen_runs:
                continue
            seen_runs.add(run_id)
            selected.append(row)
            if len(selected) >= max_runs:
                break

    nodes_map: dict[str, dict[str, Any]] = {}
    edges_map: dict[str, dict[str, Any]] = {}

    def add_node(node_id: str, label: str, kind: str, rdf_type: str, subtitle: str) -> None:
        nodes_map.setdefault(
            node_id,
            {
                "id": node_id,
                "label": label,
                "kind": kind,
                "rdfType": rdf_type,
                "subtitle": subtitle,
            },
        )

    def add_edge(src: str, pred: str, tgt: str) -> None:
        edge_id = f"{src}--{pred}--{tgt}"
        edges_map.setdefault(
            edge_id,
            {"id": edge_id, "source": src, "target": tgt, "label": pred, "predicate": pred},
        )

    for row in selected:
        run_id = _shorten(str(row["run"]))
        exp_id = _shorten(str(row["exp"]))
        sample_id = _shorten(str(row["sample"]))

        add_node(run_id, run_id, "instance", "schema:DataDownload", "Run")
        add_node(exp_id, exp_id, "instance", "prov:Activity", "Experiment")
        add_node(sample_id, sample_id, "instance", "obo:OBI_0100051", "Sample")
        add_edge(run_id, "prov:wasGeneratedBy", exp_id)
        add_edge(exp_id, "prov:used", sample_id)

        if row["study"] is not None:
            study_id = _shorten(str(row["study"]))
            title = _literal_value(row["title"])
            short_title = (title[:38] + "...") if len(title) > 41 else title
            add_node(study_id, study_id, "instance", "schema:Dataset", short_title or "Study")
            add_edge(study_id, "schema:hasPart", sample_id)
            if title:
                lit_id = f"lit:title:{study_id}"
                add_node(lit_id, short_title, "literal", "literal:dcterms:title", "dcterms:title")
                add_edge(study_id, "dcterms:title", lit_id)

        if row["platform"] is not None:
            val = _literal_value(row["platform"])
            lit_id = f"lit:platform:{val}"
            add_node(lit_id, val, "literal", "literal:ena_ont:instrumentPlatform", "Platform")
            add_edge(exp_id, "ena_ont:instrumentPlatform", lit_id)

        if row["strategy"] is not None:
            val = _literal_value(row["strategy"])
            lit_id = f"lit:strategy:{val}"
            add_node(lit_id, val, "literal", "literal:ena_ont:libraryStrategy", "Strategy")
            add_edge(exp_id, "ena_ont:libraryStrategy", lit_id)

        if row["taxon"] is not None:
            taxon_id = _shorten(str(row["taxon"]))
            add_node(taxon_id, taxon_id, "taxon", "obo:NCBITaxon", "Taxon")
            add_edge(sample_id, "ena_ont:hasTaxon", taxon_id)
            if row["taxLabel"] is not None:
                val = _literal_value(row["taxLabel"])
                lit_id = f"lit:label:{taxon_id}"
                add_node(lit_id, val, "literal", "literal:rdfs:label", "Scientific Name")
                add_edge(taxon_id, "rdfs:label", lit_id)

        if row["loc"] is not None:
            val = _literal_value(row["loc"])
            lit_id = f"lit:loc:{val}"
            add_node(lit_id, val, "literal", "literal:schema:contentLocation", "Location")
            add_edge(sample_id, "schema:contentLocation", lit_id)

    return {
        "mode": "instance",
        "nodes": list(nodes_map.values()),
        "edges": list(edges_map.values()),
    }


# --- SPARQL Traversal Extraction ---

_SPARQL_TOKEN_RE = re.compile(
    r"<[^>]+>|\"(?:\\.|[^\"\\])*\"(?:@[a-zA-Z-]+|\^\^[^\s;,.{}()]+)?|'(?:\\.|[^'\\])*'(?:@[a-zA-Z-]+|\^\^[^\s;,.{}()]+)?|[;,.{}()]|\?[A-Za-z0-9_]+|[^\s;,.{}()]+"
)
_PREFIX_DECL_RE = re.compile(r"(?i)\bPREFIX\s+([A-Za-z0-9_-]*):\s*<([^>]+)>")
_KEYWORDS_NO_TRIPLE = {
    "OPTIONAL",
    "UNION",
    "MINUS",
    "GRAPH",
    "SERVICE",
    "SELECT",
    "DISTINCT",
    "REDUCED",
    "WHERE",
    "FROM",
    "NAMED",
    "ORDER",
    "GROUP",
    "BY",
    "HAVING",
    "LIMIT",
    "OFFSET",
    "AS",
    "ASC",
    "DESC",
    "VALUES",
}


def _strip_sparql_comments(text: str) -> str:
    out: list[str] = []
    in_quote: str | None = None
    in_iri = False
    i = 0
    while i < len(text):
        ch = text[i]
        if in_quote:
            out.append(ch)
            if ch == "\\" and i + 1 < len(text):
                i += 1
                out.append(text[i])
            elif ch == in_quote:
                in_quote = None
        elif in_iri:
            out.append(ch)
            if ch == ">":
                in_iri = False
        else:
            if ch in ("'", '"'):
                in_quote = ch
                out.append(ch)
            elif ch == "<":
                in_iri = True
                out.append(ch)
            elif ch == "#":
                while i < len(text) and text[i] != "\n":
                    i += 1
                continue
            else:
                out.append(ch)
        i += 1
    return "".join(out)


def _strip_clause_with_parens(text: str, keyword: str) -> str:
    pattern = re.compile(rf"(?i)\b{keyword}\s*\(")
    while m := pattern.search(text):
        depth = 1
        idx = m.end()
        while idx < len(text) and depth > 0:
            if text[idx] == "(":
                depth += 1
            elif text[idx] == ")":
                depth -= 1
            idx += 1
        text = text[: m.start()] + " " + text[idx:]
    return text


def _extract_where_body(query: str) -> str:
    clean = _strip_sparql_comments(query)
    where_match = re.search(r"(?i)\bWHERE\s*\{", clean)
    start = where_match.end() - 1 if where_match else clean.find("{")
    if start < 0:
        return clean
    depth = 0
    for idx in range(start, len(clean)):
        if clean[idx] == "{":
            depth += 1
        elif clean[idx] == "}":
            depth -= 1
            if depth == 0:
                return clean[start + 1 : idx]
    return clean[start + 1 :]


def _normalize_term(token: str, prefixes: dict[str, str]) -> str:
    if token in ("a", "rdf:type", "<http://www.w3.org/1999/02/22-rdf-syntax-ns#type>"):
        return "rdf:type"
    if token.startswith("<") and token.endswith(">"):
        return _shorten(token)
    if ":" in token and not token.startswith(("?", '"', "'")):
        pfx, local = token.split(":", 1)
        if pfx in prefixes:
            return _shorten(f"<{prefixes[pfx]}{local}>")
    return token


def _parse_triples(query: str) -> list[tuple[str, str, str]]:
    prefixes = dict(DEFAULT_PREFIXES)
    for m in _PREFIX_DECL_RE.finditer(query):
        prefixes[m.group(1)] = m.group(2)

    body = _extract_where_body(query)
    body = _strip_clause_with_parens(body, "FILTER")
    body = _strip_clause_with_parens(body, "BIND")
    tokens = _SPARQL_TOKEN_RE.findall(body)

    triples: list[tuple[str, str, str]] = []
    cur_s: str | None = None
    cur_p: str | None = None
    buf: list[str] = []

    def flush_statement() -> None:
        nonlocal cur_s, cur_p, buf
        if len(buf) >= 3:
            triples.append((buf[0], buf[1], buf[2]))
        elif len(buf) == 2 and cur_s is not None:
            triples.append((cur_s, buf[0], buf[1]))
        elif len(buf) == 1 and cur_s is not None and cur_p is not None:
            triples.append((cur_s, cur_p, buf[0]))
        buf = []

    for tok in tokens:
        if tok in ("{", "}"):
            flush_statement()
            cur_s = None
            cur_p = None
            continue
        if tok == ".":
            flush_statement()
            cur_s = None
            cur_p = None
            continue
        if tok == ";":
            if len(buf) >= 3:
                cur_s, cur_p = buf[0], buf[1]
                triples.append((buf[0], buf[1], buf[2]))
            elif len(buf) == 2 and cur_s is not None:
                cur_p = buf[0]
                triples.append((cur_s, buf[0], buf[1]))
            elif len(buf) == 1 and cur_s is not None and cur_p is not None:
                triples.append((cur_s, cur_p, buf[0]))
            buf = []
            continue
        if tok == ",":
            if len(buf) >= 3:
                cur_s, cur_p = buf[0], buf[1]
                triples.append((buf[0], buf[1], buf[2]))
            elif len(buf) == 2 and cur_s is not None:
                cur_p = buf[0]
                triples.append((cur_s, buf[0], buf[1]))
            elif len(buf) == 1 and cur_s is not None and cur_p is not None:
                triples.append((cur_s, cur_p, buf[0]))
            buf = []
            continue
        if tok.upper() in _KEYWORDS_NO_TRIPLE:
            flush_statement()
            cur_s = None
            cur_p = None
            continue
        if tok in ("(", ")"):
            continue
        buf.append(_normalize_term(tok, prefixes))

    flush_statement()
    return triples


def extract_sparql_traversal(query: str, tool_output: str = "") -> dict[str, Any]:
    schema = _build_schema_graph()
    valid_nodes = {n["id"] for n in schema["nodes"]}
    edges_by_pred: dict[str, list[dict[str, Any]]] = {}
    for edge in schema["edges"]:
        edges_by_pred.setdefault(edge["predicate"], []).append(edge)

    triples = _parse_triples(query)
    explicit_types: dict[str, str] = {}
    inferred_types: dict[str, str] = {}
    invalid_edges: list[dict[str, str]] = []
    first_typed_class: str | None = None

    # Pass 1: explicit rdf:type assertions
    for s, p, o in triples:
        if p == "rdf:type":
            explicit_types[s] = o
            if first_typed_class is None and o in valid_nodes:
                first_typed_class = o
            if o not in valid_nodes:
                invalid_edges.append(
                    {
                        "source": o,
                        "predicate": "rdf:type",
                        "target": o,
                        "reason": f"Class '{o}' does not exist in the graph schema",
                    }
                )

    # Pass 2: infer variable types from valid schema predicates when rdf:type was omitted
    for s, p, o in triples:
        if p == "rdf:type":
            continue
        candidates = edges_by_pred.get(p)
        if not candidates:
            continue
        if s not in explicit_types and s not in inferred_types:
            inferred_types[s] = candidates[0]["source"]
        if o not in explicit_types and o not in inferred_types and o.startswith("?"):
            inferred_types[o] = candidates[0]["target"]

    steps: list[dict[str, Any]] = []
    visited_nodes: list[str] = []
    visited_predicates: list[str] = []

    def remember(items: list[str], value: str) -> None:
        if value and value not in items:
            items.append(value)

    for s, p, o in triples:
        if p == "rdf:type":
            if o in valid_nodes:
                remember(visited_nodes, o)
            continue

        s_explicit = explicit_types.get(s)
        o_explicit = explicit_types.get(o)
        s_type = s_explicit or inferred_types.get(s)
        o_type = o_explicit or inferred_types.get(o)

        candidates = edges_by_pred.get(p)
        if not candidates:
            step = {
                "source": s_type or s,
                "predicate": p,
                "target": o_type or o,
                "valid": False,
                "edge_id": None,
            }
            steps.append(step)
            invalid_edges.append(
                {
                    "source": step["source"],
                    "predicate": p,
                    "target": step["target"],
                    "reason": f"Predicate '{p}' does not exist in the graph schema",
                }
            )
            continue

        matched = None
        for cand in candidates:
            src_ok = s_explicit is None or cand["source"] == s_explicit
            tgt_ok = o_explicit is None or cand["target"] == o_explicit
            if src_ok and tgt_ok:
                matched = cand
                break

        if matched is None:
            step = {
                "source": s_explicit or candidates[0]["source"],
                "predicate": p,
                "target": o_explicit or candidates[0]["target"],
                "valid": False,
                "edge_id": None,
            }
            steps.append(step)
            invalid_edges.append(
                {
                    "source": step["source"],
                    "predicate": p,
                    "target": step["target"],
                    "reason": (
                        f"Schema mismatch: ({step['source']}) --[{p}]--> ({step['target']}) "
                        f"expected ({candidates[0]['source']}) -> ({candidates[0]['target']})"
                    ),
                }
            )
        else:
            steps.append(
                {
                    "source": matched["source"],
                    "predicate": p,
                    "target": matched["target"],
                    "valid": True,
                    "edge_id": matched["id"],
                }
            )
            remember(visited_nodes, matched["source"])
            remember(visited_nodes, matched["target"])
            remember(visited_predicates, p)

    start_nodes: list[str] = []
    if steps and steps[0]["valid"]:
        start_nodes.append(steps[0]["source"])
    elif first_typed_class:
        start_nodes.append(first_typed_class)

    is_syntax_error = "SPARQL Error:" in tool_output
    error_message: str | None = None
    if is_syntax_error:
        error_message = tool_output.strip().splitlines()[0][:240]
    elif invalid_edges:
        error_message = "; ".join(e["reason"] for e in invalid_edges[:2])

    return {
        "start_nodes": start_nodes,
        "steps": steps,
        "visited_nodes": visited_nodes,
        "visited_predicates": visited_predicates,
        "invalid_edges": invalid_edges,
        "is_error": is_syntax_error or len(invalid_edges) > 0,
        "error_message": error_message,
    }


def _extract_text(value: Any) -> str:
    if value is None:
        return ""
    if hasattr(value, "content"):
        value = value.content
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        parts: list[str] = []
        for item in value:
            if isinstance(item, dict) and "text" in item:
                parts.append(str(item["text"]))
            else:
                parts.append(str(item))
        return "\n".join(parts)
    return str(value)


def _sse(event: str, payload: dict[str, Any]) -> str:
    return f"event: {event}\ndata: {json.dumps(payload, ensure_ascii=False)}\n\n"


# --- Endpoints ---


@app.get("/api/models")
async def get_models() -> dict[str, Any]:
    try:
        async with httpx.AsyncClient(timeout=5.0) as client:
            resp = await client.get(f"{OLLAMA_BASE_URL}/api/tags")
            resp.raise_for_status()
            models = [m["name"] for m in resp.json().get("models", []) if "name" in m]
            return {"models": models, "default": MODEL_NAME}
    except Exception as exc:
        return {"models": [], "default": MODEL_NAME, "error": f"Ollama unreachable: {exc}"}


@app.get("/api/graph")
def get_graph(mode: Literal["schema", "instance"] = Query(default="schema")) -> dict[str, Any]:
    if mode == "instance":
        return _build_instance_graph()
    return _build_schema_graph()


@app.post("/api/chat")
async def chat(req: ChatRequest) -> StreamingResponse:
    async def event_stream():
        # shortcut: spawns MCP stdio client per chat request, cache in lifespan if latency matters
        client = MultiServerMCPClient(
            {
                "ena-rdf": {
                    "command": sys.executable,
                    "args": ["src/mcp_server/server.py"],
                    "transport": "stdio",
                }
            }
        )
        try:
            tools = await client.get_tools()
            llm = ChatOllama(model=req.model, temperature=0)
            agent = create_react_agent(model=llm, tools=tools, prompt=SYSTEM_PROMPT)

            tool_inputs: dict[str, tuple[str, dict[str, Any]]] = {}
            final_answer = ""

            async for ev in agent.astream_events(
                {"messages": [("user", req.message)]}, version="v2"
            ):
                kind = ev["event"]
                run_id = ev.get("run_id", "")

                if kind == "on_tool_start":
                    tool_name = ev.get("name", "")
                    tool_args = ev.get("data", {}).get("input") or {}
                    if not isinstance(tool_args, dict):
                        tool_args = {"input": tool_args}
                    tool_inputs[run_id] = (tool_name, tool_args)
                    yield _sse(
                        "tool_start",
                        {"run_id": run_id, "tool": tool_name, "args": tool_args},
                    )

                elif kind == "on_tool_end":
                    tool_name, tool_args = tool_inputs.pop(run_id, (ev.get("name", ""), {}))
                    output_str = _extract_text(ev.get("data", {}).get("output"))
                    traversal = None
                    is_error = "SPARQL Error:" in output_str
                    error_message = output_str.splitlines()[0][:240] if is_error else None

                    if tool_name == "run_sparql_query":
                        sparql = str(tool_args.get("query", ""))
                        traversal = extract_sparql_traversal(sparql, output_str)
                        is_error = traversal["is_error"]
                        error_message = traversal["error_message"]

                    yield _sse(
                        "tool_result",
                        {
                            "run_id": run_id,
                            "tool": tool_name,
                            "output_preview": output_str[:500],
                            "is_error": is_error,
                            "error_message": error_message,
                            "traversal": traversal,
                        },
                    )

                elif kind == "on_chat_model_end":
                    output_msg = ev.get("data", {}).get("output")
                    if output_msg is not None and not getattr(output_msg, "tool_calls", None):
                        text = _extract_text(output_msg).strip()
                        if text:
                            final_answer = text

            yield _sse("final_answer", {"content": final_answer})
        except Exception as exc:
            yield _sse("error", {"message": str(exc)})
        finally:
            yield _sse("done", {})

    return StreamingResponse(
        event_stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )
