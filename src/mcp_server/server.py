from pathlib import Path
from fastmcp import FastMCP
from pyoxigraph import Store, RdfFormat

TTL_PATH = Path("data/ena_microbio.ttl")

# Initialize Oxigraph store and load the RDF graph
store = Store()
if TTL_PATH.exists():
    store.load(path=str(TTL_PATH), format=RdfFormat.TURTLE)

mcp = FastMCP("ena-rdf-mcp")


@mcp.tool()
def get_graph_schema() -> str:
    """Return all RDF classes, predicates, and namespaces used in the ENA knowledge graph."""
    classes_query = "SELECT DISTINCT ?type WHERE { ?s a ?type } LIMIT 50"
    preds_query = "SELECT DISTINCT ?p WHERE { ?s ?p ?o } LIMIT 50"

    classes = [str(row["type"]) for row in store.query(classes_query)]
    preds = [str(row["p"]) for row in store.query(preds_query)]

    return (
        "Prefixes:\n"
        "  ena: <https://www.ebi.ac.uk/ena/browser/view/>\n"
        "  obo: <http://purl.obolibrary.org/obo/>\n"
        "  ena_ont: <https://example.org/ena-ontology#>\n"
        "  schema: <https://schema.org/>\n"
        "  dcterms: <http://purl.org/dc/terms/>\n"
        "  prov: <http://www.w3.org/ns/prov#>\n\n"
        f"Classes:\n- " + "\n- ".join(classes) + "\n\n"
        f"Predicates:\n- " + "\n- ".join(preds)
    )


@mcp.tool()
def run_sparql_query(query: str) -> list[dict[str, str]]:
    """Execute a read-only SPARQL SELECT query against the local ENA Oxigraph store."""
    results = store.query(query)
    variables = [v.value for v in results.variables]
    rows: list[dict[str, str]] = []

    for solution in results:
        row = {var: str(solution[var]) for var in variables if solution[var] is not None}
        rows.append(row)

    return rows


if __name__ == "__main__":
    mcp.run()