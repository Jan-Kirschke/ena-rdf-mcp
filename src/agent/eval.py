import asyncio
import os
import sys
import time
from datetime import datetime
from pathlib import Path
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_ollama import ChatOllama
from langgraph.prebuilt import create_react_agent

from src.agent.cli import SYSTEM_PROMPT

MODEL_NAME = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
OUTPUT_DIR = Path("eval_results")

BENCHMARK_QUERIES = [
    ("1. Basic Overview", "List all unique organisms (scientific names) in the knowledge graph."),
    ("1. Basic Overview", "What study titles are stored in the graph?"),
    ("2. Aggregations", "How many samples exist for each organism?"),
    ("2. Aggregations", "Which sequencing platforms and library strategies are used, and how often?"),
    ("3. Multi-Hop", "Give me 5 runs along with their experiment's sequencing platform, the sample's organism, and the study title."),
    ("3. Multi-Hop", "Which studies contain samples collected after 2020 and which sequencing platform did they use?"),
    ("4. Hallucination / Edge Case", "Are there any samples from France or from human hosts in this dataset?"),
]


async def run_benchmark() -> None:
    client = MultiServerMCPClient(
        {
            "ena-rdf": {
                "command": sys.executable,
                "args": ["src/mcp_server/server.py"],
                "transport": "stdio",
            }
        }
    )

    tools = await client.get_tools()
    llm = ChatOllama(model=MODEL_NAME, temperature=0)
    agent = create_react_agent(model=llm, tools=tools, prompt=SYSTEM_PROMPT)

    timestamp = datetime.now().strftime("%Y-%m-%d_%H-%M-%S")
    safe_model = MODEL_NAME.replace(":", "_")
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    report_path = OUTPUT_DIR / f"eval_{safe_model}_{timestamp}.md"

    lines = [
        f"# ENA RDF-MCP Benchmark Report",
        f"- **Timestamp:** {timestamp}",
        f"- **Model:** `{MODEL_NAME}`",
        f"- **Total Queries:** {len(BENCHMARK_QUERIES)}\n",
        "---\n",
    ]

    for idx, (category, question) in enumerate(BENCHMARK_QUERIES, start=1):
        print(f"[{idx}/{len(BENCHMARK_QUERIES)}] Running: {question}")
        start = time.perf_counter()
        response = await agent.ainvoke({"messages": [("user", question)]})
        elapsed = time.perf_counter() - start

        sparql_queries: list[str] = []
        sparql_errors = 0
        tool_calls_count = 0

        for msg in response["messages"]:
            if hasattr(msg, "tool_calls") and msg.tool_calls:
                for tc in msg.tool_calls:
                    tool_calls_count += 1
                    if tc["name"] == "run_sparql_query":
                        sparql_queries.append(tc["args"].get("query", ""))
            elif msg.type == "tool" and "SPARQL Error:" in str(msg.content):
                sparql_errors += 1

        final_answer = response["messages"][-1].content

        lines.extend([
            f"## Q{idx} ({category})",
            f"**Question:** {question}\n",
            f"- **Duration:** {elapsed:.2f}s",
            f"- **Tool Calls:** {tool_calls_count}",
            f"- **SPARQL Errors:** {sparql_errors}\n",
        ])

        if sparql_queries:
            lines.append("**Generated SPARQL Queries:**")
            for q in sparql_queries:
                lines.append(f"```sparql\n{q.strip()}\n```")

        lines.extend([
            "**Final Answer:**",
            f"{final_answer}\n",
            "---\n",
        ])

    report_path.write_text("\n".join(lines), encoding="utf-8")
    print(f"\nBenchmark finished! Report saved to: {report_path}")


if __name__ == "__main__":
    asyncio.run(run_benchmark())