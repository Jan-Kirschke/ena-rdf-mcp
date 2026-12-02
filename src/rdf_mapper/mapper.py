import json
from pathlib import Path
from rdflib import Graph, Literal, Namespace
from rdflib.namespace import DCTERMS, PROV, RDF, RDFS, SDO

ENA_BASE = Namespace("https://www.ebi.ac.uk/ena/browser/view/")
OBO = Namespace("http://purl.obolibrary.org/obo/")
ENA_ONT = Namespace("https://example.org/ena-ontology#")


def map_json_to_rdf(
    input_path: Path = Path("data/ena_microbio_sample.json"),
    output_path: Path = Path("data/ena_microbio.ttl"),
) -> None:
    records = json.loads(input_path.read_text(encoding="utf-8"))

    g = Graph()
    g.bind("ena", ENA_BASE)
    g.bind("obo", OBO)
    g.bind("ena_ont", ENA_ONT)
    g.bind("schema", SDO)
    g.bind("dcterms", DCTERMS)
    g.bind("prov", PROV)

    for row in records:
        study_id = row.get("study_accession")
        sample_id = row.get("sample_accession")
        exp_id = row.get("experiment_accession")
        run_id = row.get("run_accession")

        if not all([study_id, sample_id, exp_id, run_id]):
            continue

        study_uri = ENA_BASE[study_id]
        sample_uri = ENA_BASE[sample_id]
        exp_uri = ENA_BASE[exp_id]
        run_uri = ENA_BASE[run_id]

        # 1. Study
        g.add((study_uri, RDF.type, SDO.Dataset))
        if title := row.get("study_title"):
            g.add((study_uri, DCTERMS.title, Literal(title, lang="en")))

        # 2. Sample & link to Study
        g.add((sample_uri, RDF.type, OBO.OBI_0100051))  # OBO: specimen
        g.add((study_uri, SDO.hasPart, sample_uri))

        if country := row.get("country"):
            g.add((sample_uri, SDO.contentLocation, Literal(country)))
        if col_date := row.get("collection_date"):
            g.add((sample_uri, DCTERMS.date, Literal(col_date)))

        # Taxonomy
        if tax_id := row.get("tax_id"):
            taxon_uri = OBO[f"NCBITaxon_{tax_id}"]
            g.add((sample_uri, ENA_ONT.hasTaxon, taxon_uri))
            if sci_name := row.get("scientific_name"):
                g.add((taxon_uri, RDFS.label, Literal(sci_name)))

        # 3. Experiment 
        g.add((exp_uri, RDF.type, PROV.Activity))
        g.add((exp_uri, PROV.used, sample_uri))
        if platform := row.get("instrument_platform"):
            g.add((exp_uri, ENA_ONT.instrumentPlatform, Literal(platform)))
        if strategy := row.get("library_strategy"):
            g.add((exp_uri, ENA_ONT.libraryStrategy, Literal(strategy)))

        # 4. Run
        g.add((run_uri, RDF.type, SDO.DataDownload))
        g.add((run_uri, PROV.wasGeneratedBy, exp_uri))

    g.serialize(destination=output_path, format="turtle")
    print(f"Successfully mapped {len(g)} triples to {output_path}")


if __name__ == "__main__":
    map_json_to_rdf()