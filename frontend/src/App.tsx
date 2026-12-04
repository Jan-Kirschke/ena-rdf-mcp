import { Cpu, GitBranch, Network } from 'lucide-react'
import { useCallback, useEffect, useState } from 'react'
import { ChatPanel } from './components/ChatPanel'
import { GraphPanel } from './components/GraphPanel'
import type {
  ChatMessage,
  GraphMode,
  GraphPayload,
  TraversalMeta,
} from './types'

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:8000'

export default function App() {
  const [models, setModels] = useState<string[]>([])
  const [selectedModel, setSelectedModel] = useState<string>('qwen2.5:7b')
  const [modelError, setModelError] = useState<string | null>(null)

  const [graphMode, setGraphMode] = useState<GraphMode>('schema')
  const [graph, setGraph] = useState<GraphPayload | null>(null)

  const [messages, setMessages] = useState<ChatMessage[]>([])
  const [isLoading, setIsLoading] = useState(false)

  const [activeTraversal, setActiveTraversal] = useState<TraversalMeta | null>(null)
  const [traversalSeq, setTraversalSeq] = useState(0)

  // Fetch available local Ollama models
  useEffect(() => {
    fetch(`${API_BASE}/api/models`)
      .then((r) => r.json())
      .then((data: { models?: string[]; default?: string; error?: string }) => {
        const list = data.models ?? []
        setModels(list)
        if (data.error) setModelError(data.error)
        if (data.default && list.includes(data.default)) {
          setSelectedModel(data.default)
        } else if (list.length > 0) {
          setSelectedModel(list[0])
        } else if (data.default) {
          setSelectedModel(data.default)
        }
      })
      .catch(() => setModelError('Backend API unreachable at :8000'))
  }, [])

  // Fetch RDF graph whenever mode changes
  useEffect(() => {
    let cancelled = false
    fetch(`${API_BASE}/api/graph?mode=${graphMode}`)
      .then((r) => r.json())
      .then((data: GraphPayload) => {
        if (!cancelled) setGraph(data)
      })
      .catch(() => {
        // Keep previous graph if fetch fails
      })
    return () => {
      cancelled = true
    }
  }, [graphMode])

  const triggerTraversal = useCallback((traversal: TraversalMeta) => {
    setActiveTraversal(traversal)
    setTraversalSeq((s) => s + 1)
  }, [])

  const handleSend = useCallback(
    async (prompt: string) => {
      const userId = crypto.randomUUID()
      const assistantId = crypto.randomUUID()

      setMessages((prev) => [
        ...prev,
        { id: userId, role: 'user', content: prompt },
        { id: assistantId, role: 'assistant', content: '', tools: [], isStreaming: true },
      ])
      setIsLoading(true)

      try {
        const res = await fetch(`${API_BASE}/api/chat`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ message: prompt, model: selectedModel }),
        })

        if (!res.ok || !res.body) {
          throw new Error(`HTTP ${res.status}`)
        }

        const reader = res.body.getReader()
        const decoder = new TextDecoder()
        let buffer = ''

        const processBlock = (block: string) => {
          let eventType = 'message'
          const dataLines: string[] = []
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) {
              eventType = line.slice(6).trim()
            } else if (line.startsWith('data:')) {
              dataLines.push(line.slice(5).trim())
            }
          }
          if (dataLines.length === 0) return

          const payload = JSON.parse(dataLines.join('\n'))

          if (eventType === 'tool_start') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      tools: [
                        ...(m.tools ?? []),
                        {
                          runId: payload.run_id,
                          tool: payload.tool,
                          args: payload.args ?? {},
                          status: 'running',
                        },
                      ],
                    }
                  : m,
              ),
            )
          } else if (eventType === 'tool_result') {
            const traversal: TraversalMeta | null = payload.traversal ?? null
            if (traversal) {
              triggerTraversal(traversal)
            }
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      tools: (m.tools ?? []).map((t) =>
                        t.runId === payload.run_id
                          ? {
                              ...t,
                              status: payload.is_error ? 'error' : 'success',
                              outputPreview: payload.output_preview,
                              errorMessage: payload.error_message,
                              traversal,
                            }
                          : t,
                      ),
                    }
                  : m,
              ),
            )
          } else if (eventType === 'final_answer') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? { ...m, content: payload.content || 'No response generated.' }
                  : m,
              ),
            )
          } else if (eventType === 'error') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId
                  ? {
                      ...m,
                      content: `**Error:** ${payload.message || 'Agent execution failed.'}`,
                    }
                  : m,
              ),
            )
          } else if (eventType === 'done') {
            setMessages((prev) =>
              prev.map((m) =>
                m.id === assistantId ? { ...m, isStreaming: false } : m,
              ),
            )
          }
        }

        while (true) {
          const { value, done } = await reader.read()
          if (done) break
          buffer += decoder.decode(value, { stream: true })
          const parts = buffer.split('\n\n')
          buffer = parts.pop() ?? ''
          for (const part of parts) {
            if (part.trim()) processBlock(part)
          }
        }
        if (buffer.trim()) processBlock(buffer)
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Request failed'
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId
              ? { ...m, content: `**Connection Error:** ${msg}`, isStreaming: false }
              : m,
          ),
        )
      } finally {
        setIsLoading(false)
        setMessages((prev) =>
          prev.map((m) =>
            m.id === assistantId ? { ...m, isStreaming: false } : m,
          ),
        )
      }
    },
    [selectedModel, triggerTraversal],
  )

  return (
    <div className="h-screen w-screen flex flex-col overflow-hidden bg-zinc-950 text-zinc-100">
      {/* Top Bar */}
      <header className="h-13 shrink-0 border-b border-zinc-800/90 bg-zinc-900/80 backdrop-blur px-4 flex items-center justify-between gap-4">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-8 h-8 rounded-lg bg-cyan-500/15 border border-cyan-500/40 flex items-center justify-center shrink-0">
            <Network className="w-4 h-4 text-cyan-400" />
          </div>
          <div className="min-w-0">
            <h1 className="text-sm font-semibold tracking-tight text-zinc-100 truncate">
              ENA RDF-MCP Explorer
            </h1>
            <p className="text-[11px] text-zinc-500 truncate">
              Oxigraph SPARQL &bull; LangGraph ReAct Live Tracer
            </p>
          </div>
        </div>

        <div className="flex items-center gap-3 shrink-0">
          {/* Model Selector */}
          <div className="flex items-center gap-1.5">
            <Cpu className="w-3.5 h-3.5 text-zinc-400" />
            <label htmlFor="model-select" className="sr-only">
              Ollama Model
            </label>
            <select
              id="model-select"
              value={selectedModel}
              onChange={(e) => setSelectedModel(e.target.value)}
              title={modelError || 'Select local Ollama model'}
              className="bg-zinc-950 border border-zinc-700/90 rounded-md px-2.5 py-1 text-xs font-mono text-zinc-200 focus:outline-none focus:border-cyan-500/80 cursor-pointer"
            >
              {models.length > 0 ? (
                models.map((m) => (
                  <option key={m} value={m}>
                    {m}
                  </option>
                ))
              ) : (
                <option value={selectedModel}>
                  {selectedModel} {modelError ? '(offline)' : ''}
                </option>
              )}
            </select>
          </div>

          {/* Schema / Instance Toggle */}
          <div className="inline-flex items-center rounded-md bg-zinc-950 border border-zinc-800 p-0.5 text-xs">
            <button
              type="button"
              onClick={() => setGraphMode('schema')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors cursor-pointer ${
                graphMode === 'schema'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <GitBranch className="w-3 h-3" />
              Schema Graph
            </button>
            <button
              type="button"
              onClick={() => setGraphMode('instance')}
              className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded transition-colors cursor-pointer ${
                graphMode === 'instance'
                  ? 'bg-cyan-500/20 text-cyan-200 border border-cyan-500/40'
                  : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
              }`}
            >
              <Network className="w-3 h-3" />
              Instance Graph
            </button>
          </div>
        </div>
      </header>

      {/* Split-Screen Workspace: 45% Chat / 55% Live Graph */}
      <main className="flex-1 flex min-h-0 overflow-hidden">
        <div className="w-[45%] min-w-[340px] h-full min-h-0">
          <ChatPanel
            messages={messages}
            isLoading={isLoading}
            onSend={handleSend}
            onReplayTraversal={triggerTraversal}
          />
        </div>
        <div className="w-[55%] flex-1 h-full min-h-0">
          <GraphPanel
            graph={graph}
            activeTraversal={activeTraversal}
            traversalSeq={traversalSeq}
            onResetHighlight={() => setActiveTraversal(null)}
          />
        </div>
      </main>
    </div>
  )
}
