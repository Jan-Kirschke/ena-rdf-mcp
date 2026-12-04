import json
from pathlib import Path
from fastmcp import FastMCP
from pyoxigraph import Store, RdfFormat

TTL_PATH = Path("data/ena_microbio.ttl")

DEFAULT_PREFIXES = {
    "ena": "https://www.ebi.ac.uk/ena/browser/view/",
    "obo": "http://purl.obolibrary.org/obo/",
    "ena_ont": "https://example.org/ena-ontology#",
    "schema": "https://schema.org/",
    "dcterms": "http://purl.org/dc/terms/",
    "prov": "http://www.w3.org/ns/prov#",
    "rdf": "http://www.w3.org/1999/02/22-rdf-syntax-ns#",
    "rdfs": "http://www.w3.org/2000/01/rdf-schema#",
    "xsd": "http://www.w3.org/2001/XMLSchema#",
}

store = Store()
if TTL_PATH.exists():
    store.load(path=str(TTL_PATH), format=RdfFormat.TURTLE)

mcp = FastMCP("ena-rdf-mcp")


def _shorten(uri: str) -> str:
    clean = uri.strip("<>")
    for prefix, ns in DEFAULT_PREFIXES.items():
        if clean.startswith(ns):
            return f"{prefix}:{clean[len(ns):]}"
    return uri


@mcp.tool()
def get_graph_schema() -> str:
    """Return prefixes and the exact graph structure (SubjectClass -> Predicate -> ObjectClass/Literal)."""
    pattern_query = """
                    SELECT DISTINCT ?sType ?p ?oType (isIRI(?o) AS ?oIsIri) WHERE {
                        ?s ?p ?o .
                        OPTIONAL { ?s a ?sType . }
                        OPTIONAL { ?o a ?oType . }
                        FILTER(?p != <http://www.w3.org/1999/02/22-rdf-syntax-ns#type>)
                    } LIMIT 100
                    """
    patterns = []
    for row in store.query(pattern_query):
        s_type = _shorten(str(row["sType"])) if row["sType"] else "?untyped_uri [no rdf:type]"
        pred = _shorten(str(row["p"]))
        if row["oType"]:
            o_type = _shorten(str(row["oType"]))
        elif row["oIsIri"].value == "true":
            o_type = "?untyped_uri [no rdf:type]"
        else:
            o_type = "Literal"
        patterns.append(f"  ({s_type}) --[{pred}]--> ({o_type})")

    prefix_lines = "\n".join(f"  {k}: <{v}>" for k, v in DEFAULT_PREFIXES.items())
    return (
        f"Prefixes:\n{prefix_lines}\n\n"
        f"Graph Structure (use ONLY these exact classes and predicates; "
        f"nodes marked '[no rdf:type]' have NO rdf:type triple, never use `a` on them):\n"
        + "\n".join(sorted(set(patterns)))
    )


@mcp.tool()
def run_sparql_query(query: str) -> str:
    """Execute a read-only SPARQL SELECT query against the local ENA Oxigraph store."""
    # Prepend missing standard prefixes automatically
    missing_prefixes = [
        f"PREFIX {k}: <{v}>"
        for k, v in DEFAULT_PREFIXES.items()
        if f"PREFIX {k}:" not in query and f"prefix {k}:" not in query
    ]
    full_query = "\n".join(missing_prefixes) + "\n" + query

    try:
        results = store.query(full_query)
        variables = [v.value for v in results.variables]
        rows = [
            {var: str(solution[var]) for var in variables if solution[var] is not None}
            for solution in results
        ]
        if not rows:
            return "Query executed successfully, but returned 0 results."
        return json.dumps(rows[:50], indent=2, ensure_ascii=False)
    except Exception as e:
        return f"SPARQL Error: {e}. Please fix the query syntax or predicates and try again."


if __name__ == "__main__":
    mcp.run()