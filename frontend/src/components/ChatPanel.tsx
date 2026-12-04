import {
  AlertTriangle,
  Bot,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Database,
  Loader2,
  Send,
  Sparkles,
  Terminal,
  User,
} from 'lucide-react'
import { useEffect, useRef, useState } from 'react'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { ChatMessage, ToolTrace, TraversalMeta } from '../types'
import { SparqlBlock } from './SparqlBlock'

interface ChatPanelProps {
  messages: ChatMessage[]
  isLoading: boolean
  onSend: (prompt: string) => void
  onReplayTraversal: (traversal: TraversalMeta) => void
}

const PRESETS = [
  {
    label: 'Unique organisms',
    prompt: 'List all unique organisms (scientific names) in the knowledge graph.',
  },
  {
    label: 'Platforms & strategies',
    prompt: 'Which sequencing platforms and library strategies are used, and how often?',
  },
  {
    label: '5 runs multi-hop',
    prompt:
      "Give me 5 runs along with their experiment's sequencing platform, the sample's organism, and the study title.",
  },
]

function ReasoningAccordion({
  tools,
  isStreaming,
  onReplayTraversal,
}: {
  tools: ToolTrace[]
  isStreaming?: boolean
  onReplayTraversal: (traversal: TraversalMeta) => void
}) {
  const [open, setOpen] = useState(true)
  const errorCount = tools.filter((t) => t.status === 'error').length
  const sparqlCount = tools.filter((t) => t.tool === 'run_sparql_query').length
  const schemaCall = tools.find((t) => t.tool === 'get_graph_schema')
  const selfCorrected =
    errorCount > 0 &&
    tools.some((t) => t.tool === 'run_sparql_query' && t.status === 'success')

  return (
    <div className="mb-2.5 rounded-lg border border-zinc-800/90 bg-zinc-900/60 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((prev) => !prev)}
        className="w-full flex items-center justify-between gap-2 px-3 py-2 text-xs text-zinc-300 hover:bg-zinc-800/50 transition-colors cursor-pointer"
      >
        <div className="flex items-center gap-2 min-w-0">
          {open ? (
            <ChevronDown className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          ) : (
            <ChevronRight className="w-3.5 h-3.5 text-zinc-400 shrink-0" />
          )}
          <Terminal className="w-3.5 h-3.5 text-cyan-400 shrink-0" />
          <span className="font-medium text-zinc-200 truncate">
            Reasoning &amp; Tool Calls
          </span>
          <span className="text-[11px] text-zinc-500">
            ({tools.length} {tools.length === 1 ? 'step' : 'steps'})
          </span>
          {isStreaming && (
            <Loader2 className="w-3 h-3 text-cyan-400 animate-spin shrink-0" />
          )}
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          {schemaCall && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-zinc-800 text-[10px] text-zinc-300 border border-zinc-700/70">
              <Database className="w-2.5 h-2.5 text-cyan-400" />
              schema
            </span>
          )}
          {sparqlCount > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-cyan-950/60 text-[10px] text-cyan-300 border border-cyan-500/30">
              {sparqlCount} SPARQL
            </span>
          )}
          {errorCount > 0 && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-rose-950/70 text-[10px] text-rose-300 border border-rose-500/40">
              <AlertTriangle className="w-2.5 h-2.5" />
              {selfCorrected ? 'Self-corrected' : `${errorCount} error`}
            </span>
          )}
        </div>
      </button>

      {open && (
        <div className="px-3 pb-3 pt-1 space-y-2.5 border-t border-zinc-800/80">
          {tools.map((t, idx) => {
            const sparqlQuery =
              t.tool === 'run_sparql_query' && typeof t.args.query === 'string'
                ? t.args.query
                : null

            return (
              <div key={t.runId || idx} className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-1.5 min-w-0">
                    {t.status === 'running' && (
                      <Loader2 className="w-3.5 h-3.5 text-cyan-400 animate-spin shrink-0" />
                    )}
                    {t.status === 'success' && (
                      <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    )}
                    {t.status === 'error' && (
                      <AlertTriangle className="w-3.5 h-3.5 text-rose-400 shrink-0" />
                    )}
                    <code className="text-[11.5px] font-mono text-zinc-200 truncate">
                      {t.tool}
                    </code>
                    {t.tool === 'get_graph_schema' && (
                      <span className="text-[11px] text-zinc-500">
                        {t.status === 'running'
                          ? 'Inspecting RDF schema...'
                          : 'Loaded classes & predicates'}
                      </span>
                    )}
                  </div>
                  {t.status === 'error' && (
                    <span className="px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300 border border-rose-500/30 text-[10px] font-medium shrink-0">
                      Error / Hallucination
                    </span>
                  )}
                </div>

                {sparqlQuery && (
                  <SparqlBlock
                    query={sparqlQuery}
                    isError={t.status === 'error'}
                    onReplay={
                      t.traversal
                        ? () => onReplayTraversal(t.traversal!)
                        : undefined
                    }
                  />
                )}

                {t.errorMessage && (
                  <div className="text-[11px] text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded px-2.5 py-1.5 font-mono">
                    {t.errorMessage}
                  </div>
                )}

                {t.outputPreview && t.tool === 'run_sparql_query' && !t.errorMessage && (
                  <details className="text-[11px] text-zinc-400">
                    <summary className="cursor-pointer hover:text-zinc-200 select-none">
                      Result preview
                    </summary>
                    <pre className="mt-1 p-2 rounded bg-zinc-950 border border-zinc-800/80 overflow-x-auto max-h-36 text-[10.5px] text-zinc-300 font-mono">
                      {t.outputPreview}
                    </pre>
                  </details>
                )}
              </div>
            )
          })}
        </div>
      )}
    </div>
  )
}

export function ChatPanel({
  messages,
  isLoading,
  onSend,
  onReplayTraversal,
}: ChatPanelProps) {
  const [input, setInput] = useState('')
  const endRef = useRef<HTMLDivElement>(null)

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' })
  }, [messages])

  const submit = (text: string) => {
    const trimmed = text.trim()
    if (!trimmed || isLoading) return
    setInput('')
    onSend(trimmed)
  }

  return (
    <section className="flex flex-col h-full bg-zinc-950 border-r border-zinc-800/90">
      {/* Messages */}
      <div className="flex-1 overflow-y-auto px-4 py-4 space-y-5">
        {messages.length === 0 && (
          <div className="h-full flex flex-col items-center justify-center text-center px-6 py-12">
            <div className="w-11 h-11 rounded-xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center mb-3">
              <Sparkles className="w-5 h-5 text-cyan-400" />
            </div>
            <h2 className="text-sm font-semibold text-zinc-100 mb-1">
              Query the ENA Microbiome Knowledge Graph
            </h2>
            <p className="text-xs text-zinc-400 max-w-sm leading-relaxed">
              Ask natural-language bioinformatics questions. Watch the LangGraph ReAct
              agent inspect the RDF schema, generate SPARQL, and traverse the graph live.
            </p>
          </div>
        )}

        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-3 ${msg.role === 'user' ? 'justify-end' : 'justify-start'}`}
          >
            {msg.role === 'assistant' && (
              <div className="w-7 h-7 rounded-lg bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center shrink-0 mt-0.5">
                <Bot className="w-4 h-4 text-cyan-400" />
              </div>
            )}

            <div
              className={`min-w-0 ${
                msg.role === 'user'
                  ? 'max-w-[85%] rounded-xl rounded-tr-sm bg-zinc-800/90 border border-zinc-700/80 px-3.5 py-2.5 text-sm text-zinc-100'
                  : 'flex-1 max-w-[92%]'
              }`}
            >
              {msg.role === 'assistant' && msg.tools && msg.tools.length > 0 && (
                <ReasoningAccordion
                  tools={msg.tools}
                  isStreaming={msg.isStreaming}
                  onReplayTraversal={onReplayTraversal}
                />
              )}

              {msg.role === 'user' ? (
                <p className="whitespace-pre-wrap leading-relaxed text-[13.5px]">
                  {msg.content}
                </p>
              ) : (
                <div className="rounded-xl rounded-tl-sm bg-zinc-900/70 border border-zinc-800/80 px-3.5 py-2.5 text-[13.5px] leading-relaxed text-zinc-200">
                  {msg.content ? (
                    <div className="space-y-2 [&_ul]:list-disc [&_ul]:pl-5 [&_ol]:list-decimal [&_ol]:pl-5 [&_li]:my-0.5 [&_code]:font-mono [&_code]:text-xs [&_code]:bg-zinc-950 [&_code]:px-1 [&_code]:py-0.5 [&_code]:rounded [&_code]:text-cyan-300 [&_pre]:bg-zinc-950 [&_pre]:p-2.5 [&_pre]:rounded-md [&_pre]:border [&_pre]:border-zinc-800 [&_pre]:overflow-x-auto [&_strong]:text-zinc-100 [&_table]:w-full [&_table]:text-xs [&_th]:text-left [&_th]:border-b [&_th]:border-zinc-700 [&_th]:pb-1 [&_td]:py-1 [&_td]:border-b [&_td]:border-zinc-800/70">
                      <ReactMarkdown remarkPlugins={[remarkGfm]}>
                        {msg.content}
                      </ReactMarkdown>
                    </div>
                  ) : (
                    <div className="flex items-center gap-2 text-xs text-zinc-400">
                      <Loader2 className="w-3.5 h-3.5 animate-spin text-cyan-400" />
                      <span>Agent is reasoning...</span>
                    </div>
                  )}
                </div>
              )}
            </div>

            {msg.role === 'user' && (
              <div className="w-7 h-7 rounded-lg bg-zinc-800 border border-zinc-700 flex items-center justify-center shrink-0 mt-0.5">
                <User className="w-3.5 h-3.5 text-zinc-300" />
              </div>
            )}
          </div>
        ))}
        <div ref={endRef} />
      </div>

      {/* Presets & Input */}
      <div className="border-t border-zinc-800/90 bg-zinc-900/50 p-3 space-y-2.5">
        <div className="flex flex-wrap gap-1.5">
          {PRESETS.map((preset) => (
            <button
              key={preset.label}
              type="button"
              disabled={isLoading}
              onClick={() => submit(preset.prompt)}
              className="px-2.5 py-1 rounded-full text-[11px] font-medium bg-zinc-900 border border-zinc-700/80 text-zinc-300 hover:border-cyan-500/60 hover:text-cyan-200 hover:bg-cyan-950/30 disabled:opacity-40 transition-colors cursor-pointer"
            >
              {preset.label}
            </button>
          ))}
        </div>

        <form
          onSubmit={(e) => {
            e.preventDefault()
            submit(input)
          }}
          className="flex items-center gap-2"
        >
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            disabled={isLoading}
            placeholder="Ask about organisms, sequencing platforms, studies, or runs..."
            className="flex-1 bg-zinc-950 border border-zinc-700/90 rounded-lg px-3 py-2 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none focus:border-cyan-500/80 focus:ring-1 focus:ring-cyan-500/30 disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={isLoading || !input.trim()}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg bg-cyan-500/90 hover:bg-cyan-400 text-zinc-950 font-semibold text-sm disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
          >
            {isLoading ? (
              <Loader2 className="w-4 h-4 animate-spin" />
            ) : (
              <Send className="w-4 h-4" />
            )}
            <span>Send</span>
          </button>
        </form>
      </div>
    </section>
  )
}
