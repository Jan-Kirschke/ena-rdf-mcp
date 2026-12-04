import { Check, Copy, Play } from 'lucide-react'
import { useState } from 'react'

interface SparqlBlockProps {
  query: string
  isError?: boolean
  onReplay?: () => void
}

const TOKEN_RE =
  /(#[^\n]*|"(?:\\.|[^"\\])*"(?:@[a-zA-Z-]+|\^\^[^\s;,.{}()]+)?|'(?:\\.|[^'\\])*'|<[^>]+>|\?[A-Za-z0-9_]+|\b(?:SELECT|DISTINCT|REDUCED|WHERE|PREFIX|OPTIONAL|FILTER|GROUP|BY|ORDER|ASC|DESC|LIMIT|OFFSET|COUNT|SUM|AVG|MIN|MAX|AS|UNION|MINUS|BIND|VALUES|CONTAINS|STR|STRLEN|LCASE|UCASE|REGEX|NOT|EXISTS|HAVING|FROM)\b|[A-Za-z_][A-Za-z0-9_-]*:[A-Za-z0-9_.-]+)/gi

const KEYWORDS = new Set([
  'SELECT', 'DISTINCT', 'REDUCED', 'WHERE', 'PREFIX', 'OPTIONAL', 'FILTER',
  'GROUP', 'BY', 'ORDER', 'ASC', 'DESC', 'LIMIT', 'OFFSET', 'COUNT', 'SUM',
  'AVG', 'MIN', 'MAX', 'AS', 'UNION', 'MINUS', 'BIND', 'VALUES', 'CONTAINS',
  'STR', 'STRLEN', 'LCASE', 'UCASE', 'REGEX', 'NOT', 'EXISTS', 'HAVING', 'FROM',
])

function highlightSparql(code: string) {
  const nodes: React.ReactNode[] = []
  let lastIndex = 0
  let match: RegExpExecArray | null
  const re = new RegExp(TOKEN_RE.source, 'gi')

  while ((match = re.exec(code)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(code.slice(lastIndex, match.index))
    }
    const tok = match[0]
    let cls = 'text-zinc-200'
    if (tok.startsWith('#')) {
      cls = 'text-zinc-500 italic'
    } else if (tok.startsWith('"') || tok.startsWith("'")) {
      cls = 'text-amber-300'
    } else if (tok.startsWith('?')) {
      cls = 'text-cyan-300 font-medium'
    } else if (tok.startsWith('<')) {
      cls = 'text-emerald-300'
    } else if (KEYWORDS.has(tok.toUpperCase())) {
      cls = 'text-sky-400 font-semibold'
    } else if (tok.includes(':')) {
      cls = 'text-emerald-300'
    }
    nodes.push(
      <span key={match.index} className={cls}>
        {tok}
      </span>,
    )
    lastIndex = re.lastIndex
  }
  if (lastIndex < code.length) {
    nodes.push(code.slice(lastIndex))
  }
  return nodes
}

export function SparqlBlock({ query, isError, onReplay }: SparqlBlockProps) {
  const [copied, setCopied] = useState(false)

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(query)
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    } catch {
      // Clipboard API unavailable in non-secure context
    }
  }

  return (
    <div
      className={`rounded-md border text-xs font-mono overflow-hidden ${
        isError
          ? 'border-rose-500/40 bg-rose-950/20'
          : 'border-zinc-800 bg-zinc-950/90'
      }`}
    >
      <div className="flex items-center justify-between px-2.5 py-1.5 border-b border-zinc-800/80 bg-zinc-900/70">
        <span className="text-[10px] uppercase tracking-wider text-zinc-400 font-sans font-medium">
          SPARQL Query
        </span>
        <div className="flex items-center gap-1.5">
          {onReplay && (
            <button
              type="button"
              onClick={onReplay}
              className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-sans text-cyan-300 hover:bg-cyan-500/15 transition-colors cursor-pointer"
              title="Replay traversal on graph"
            >
              <Play className="w-3 h-3" />
              Trace
            </button>
          )}
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[11px] font-sans text-zinc-400 hover:text-zinc-100 hover:bg-zinc-800 transition-colors cursor-pointer"
            title="Copy SPARQL query"
          >
            {copied ? (
              <>
                <Check className="w-3 h-3 text-emerald-400" />
                <span className="text-emerald-400">Copied</span>
              </>
            ) : (
              <>
                <Copy className="w-3 h-3" />
                <span>Copy</span>
              </>
            )}
          </button>
        </div>
      </div>
      <pre className="p-2.5 overflow-x-auto leading-relaxed whitespace-pre-wrap break-words text-[11.5px]">
        {highlightSparql(query.trim())}
      </pre>
    </div>
  )
}
