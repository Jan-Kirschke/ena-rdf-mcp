from fastapi.testclient import TestClient

from src.api.main import app, extract_sparql_traversal

client = TestClient(app)


def test_graph_schema_and_instance():
    res = client.get("/api/graph?mode=schema")
    assert res.status_code == 200
    data = res.json()
    assert data["mode"] == "schema"
    node_ids = {n["id"] for n in data["nodes"]}
    preds = {e["predicate"] for e in data["edges"]}
    assert {"schema:Dataset", "schema:DataDownload", "prov:Activity", "obo:OBI_0100051", "obo:NCBITaxon"} <= node_ids
    assert {"prov:wasGeneratedBy", "prov:used", "ena_ont:hasTaxon", "rdfs:label", "schema:hasPart"} <= preds

    inst = client.get("/api/graph?mode=instance")
    assert inst.status_code == 200
    inst_data = inst.json()
    assert inst_data["mode"] == "instance"
    assert 10 <= len(inst_data["nodes"]) <= 80
    assert len(inst_data["edges"]) > 0


def test_sparql_traversal_valid_multihop():
    query = """
    SELECT ?run ?platform ?org WHERE {
      ?run a schema:DataDownload ;
           prov:wasGeneratedBy ?exp .
      ?exp ena_ont:instrumentPlatform ?platform ;
           prov:used ?sample .
      ?sample ena_ont:hasTaxon ?taxon .
      ?taxon rdfs:label ?org .
    } LIMIT 5
    """
    t = extract_sparql_traversal(query, '[{"run": "ena:ERR1"}]')
    assert t["is_error"] is False
    assert t["invalid_edges"] == []
    assert t["start_nodes"] == ["schema:DataDownload"]
    assert [s["predicate"] for s in t["steps"]] == [
        "prov:wasGeneratedBy",
        "ena_ont:instrumentPlatform",
        "prov:used",
        "ena_ont:hasTaxon",
        "rdfs:label",
    ]
    assert all(s["valid"] for s in t["steps"])


def test_sparql_traversal_flags_hallucinations_and_mismatches():
    hallucinated = """
    SELECT ?sample ?host WHERE {
      ?sample a ena:Sample ;
              ena_ont:hasHostOrganism ?host .
    }
    """
    t1 = extract_sparql_traversal(hallucinated, "Query executed successfully, but returned 0 results.")
    assert t1["is_error"] is True
    assert len(t1["invalid_edges"]) == 2

    mismatch = """
    SELECT ?run ?study WHERE {
      ?run a schema:DataDownload .
      ?study a schema:Dataset ;
             schema:hasPart ?run .
    }
    """
    t2 = extract_sparql_traversal(mismatch, "Query executed successfully, but returned 0 results.")
    assert t2["is_error"] is True
    assert any(e["predicate"] == "schema:hasPart" for e in t2["invalid_edges"])

    syntax_err = extract_sparql_traversal("SELECT ?x WHERE { ?x dcterms:title ?t LIMIT 5 }", "SPARQL Error: unexpected LIMIT")
    assert syntax_err["is_error"] is True
    assert "SPARQL Error:" in (syntax_err["error_message"] or "")
