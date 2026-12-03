import asyncio
import os
import sys
from langchain_mcp_adapters.client import MultiServerMCPClient
from langchain_ollama import ChatOllama
from langgraph.prebuilt import create_react_agent

MODEL_NAME = os.getenv("OLLAMA_MODEL", "qwen2.5:7b")
temperature = 0

SYSTEM_PROMPT = (
    "You are a bioinformatics assistant with access to a local ENA RDF knowledge graph. "
    "Always call `get_graph_schema` first to inspect the exact graph structure. "
    "Use ONLY classes and predicates shown in the schema—never invent new ones. "
    "Never guess scientific names from NCBI Taxon IDs; always retrieve them via `rdfs:label`. "
    "Base your final answer strictly on the SPARQL query results."
)


async def main() -> None:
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
    llm = ChatOllama(model=MODEL_NAME, temperature=temperature)

    # Build the LangGraph ReAct agent
    agent = create_react_agent(model=llm, tools=tools, prompt=SYSTEM_PROMPT)

    print(f"ENA LangGraph Agent ready (model: {MODEL_NAME}). Type 'exit' to quit.\n")

    while True:
        user_input = input("Ask ENA > ").strip()
        if not user_input or user_input.lower() in {"exit", "quit"}:
            break

        response = await agent.ainvoke({"messages": [("user", user_input)]})

        for msg in response["messages"]:
            if hasattr(msg, "tool_calls") and msg.tool_calls:
                for tc in msg.tool_calls:
                    print(f"\n[Tool Call] {tc['name']}: {tc['args']}")
            elif msg.type == "tool":
                preview = str(msg.content)[:300]
                print(f"[Tool Result] {preview}...")

        final_message = response["messages"][-1]
        print(f"\n{final_message.content}\n")


if __name__ == "__main__":
    asyncio.run(main())