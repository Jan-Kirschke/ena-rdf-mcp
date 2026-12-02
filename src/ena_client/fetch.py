import json
from pathlib import Path
import httpx

ENA_API_URL = "https://www.ebi.ac.uk/ena/portal/api/search"

query = 'tax_tree(2) AND country="Germany"' # https://www.ncbi.nlm.nih.gov/datasets/taxonomy/2/

FIELDS = [
    "study_accession",
    "study_title",
    "sample_accession",
    "experiment_accession",
    "run_accession",
    "tax_id",
    "scientific_name",
    "country",
    "collection_date",
    "instrument_platform",
    "library_strategy",
]


def fetch_microbiology_subset(limit: int = 50, output_path: Path = Path("data/ena_microbio_sample.json")) -> None:
    params = {
        "result": "read_run",
        "query": query,  
        "fields": ",".join(FIELDS),
        "format": "json",
        "limit": limit,
    }

    with httpx.Client(timeout=30.0) as client:
        response = client.get(ENA_API_URL, params=params)
        response.raise_for_status()
        data = response.json()

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(data, indent=2, ensure_ascii=False), encoding="utf-8")
    print(f"Saved: {len(data)} Data Points in {output_path}")


if __name__ == "__main__":
    fetch_microbiology_subset()