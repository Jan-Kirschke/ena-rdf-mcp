import dagre from '@dagrejs/dagre'
import {
  Background,
  BackgroundVariant,
  Controls,
  Handle,
  MarkerType,
  Position,
  ReactFlow,
  ReactFlowProvider,
  useReactFlow,
  type Edge,
  type Node,
  type NodeProps,
} from '@xyflow/react'
import { AlertTriangle, RotateCcw } from 'lucide-react'
import { useEffect, useMemo, useRef, useState } from 'react'
import type { ApiGraphNode, GraphPayload, TraversalMeta } from '../types'

interface RdfNodeData extends Record<string, unknown> {
  label: string
  kind: ApiGraphNode['kind']
  subtitle?: string
  count?: number
  rdfType?: string
  highlight: 'idle' | 'dimmed' | 'start' | 'active' | 'error'
}

type RdfFlowNode = Node<RdfNodeData, 'rdfNode'>

function RdfNode({ data }: NodeProps<RdfFlowNode>) {
  const isLiteral = data.kind === 'literal'
  const isTaxon = data.kind === 'taxon'

  let borderCls = 'border-zinc-700/90 bg-zinc-900/95'
  if (isLiteral) {
    borderCls = 'border-zinc-800 bg-zinc-950/90 border-dashed'
  } else if (isTaxon) {
    borderCls = 'border-teal-500/40 bg-zinc-900/95'
  }

  let stateCls = ''
  if (data.highlight === 'start') {
    borderCls = 'border-cyan-400 bg-cyan-950/50'
    stateCls = 'node-glow-start'
  } else if (data.highlight === 'active') {
    borderCls = 'border-emerald-400 bg-emerald-950/45 shadow-[0_0_20px_rgba(52,211,153,0.3)]'
  } else if (data.highlight === 'error') {
    borderCls = 'border-rose-500 bg-rose-950/50'
    stateCls = 'node-glow-error'
  } else if (data.highlight === 'dimmed') {
    stateCls = 'opacity-35'
  }

  return (
    <div
      className={`relative rounded-lg border px-3 py-2 min-w-[170px] max-w-[230px] transition-all duration-300 ${borderCls} ${stateCls}`}
    >
      <Handle
        type="target"
        position={Position.Left}
        className="!w-2 !h-2 !bg-zinc-600 !border-zinc-900"
      />

      {data.highlight === 'start' && (
        <span className="absolute -top-2.5 left-2.5 px-1.5 py-0.5 rounded bg-cyan-400 text-zinc-950 text-[9px] font-bold tracking-wider uppercase shadow">
          Start
        </span>
      )}
      {data.highlight === 'error' && (
        <span className="absolute -top-2.5 right-2.5 px-1.5 py-0.5 rounded bg-rose-500 text-white text-[9px] font-bold tracking-wider uppercase shadow">
          Invalid
        </span>
      )}

      <div className="flex items-center justify-between gap-2">
        <span
          className={`text-[10px] uppercase tracking-wider font-medium truncate ${
            isLiteral
              ? 'text-zinc-500'
              : isTaxon
                ? 'text-teal-400'
                : 'text-cyan-400/90'
          }`}
        >
          {data.subtitle || data.kind}
        </span>
        {typeof data.count === 'number' && data.count > 0 && (
          <span className="text-[10px] font-mono px-1.5 py-0.2 rounded bg-zinc-800/90 text-zinc-400 border border-zinc-700/70 shrink-0">
            {data.count}
          </span>
        )}
      </div>

      <div
        className={`mt-0.5 font-mono text-xs truncate ${
          isLiteral ? 'text-amber-200/90' : 'text-zinc-100 font-semibold'
        }`}
        title={data.label}
      >
        {data.label}
      </div>

      <Handle
        type="source"
        position={Position.Right}
        className="!w-2 !h-2 !bg-zinc-600 !border-zinc-900"
      />
    </div>
  )
}

const NODE_TYPES = { rdfNode: RdfNode }

function layoutGraph(payload: GraphPayload): {
  nodes: RdfFlowNode[]
  edges: Edge[]
} {
  const g = new dagre.graphlib.Graph()
  g.setDefaultEdgeLabel(() => ({}))
  const isInstance = payload.mode === 'instance'
  g.setGraph({
    rankdir: 'LR',
    nodesep: isInstance ? 28 : 48,
    ranksep: isInstance ? 115 : 135,
    marginx: 24,
    marginy: 24,
  })

  for (const n of payload.nodes) {
    const w = n.kind === 'literal' ? 190 : 210
    const h = 58
    g.setNode(n.id, { width: w, height: h })
  }
  for (const e of payload.edges) {
    g.setEdge(e.source, e.target)
  }

  dagre.layout(g)

  const nodes: RdfFlowNode[] = payload.nodes.map((n) => {
    const pos = g.node(n.id)
    const w = n.kind === 'literal' ? 190 : 210
    const h = 58
    return {
      id: n.id,
      type: 'rdfNode',
      position: { x: pos.x - w / 2, y: pos.y - h / 2 },
      data: {
        label: n.label,
        kind: n.kind,
        subtitle: n.subtitle,
        count: n.count,
        rdfType: n.rdfType,
        highlight: 'idle',
      },
    }
  })

  const edges: Edge[] = payload.edges.map((e) => ({
    id: e.id,
    source: e.source,
    target: e.target,
    label: e.label,
    data: { predicate: e.predicate },
    type: 'smoothstep',
    markerEnd: {
      type: MarkerType.ArrowClosed,
      color: '#52525b',
      width: 16,
      height: 16,
    },
    style: { stroke: '#3f3f46', strokeWidth: 1.5 },
    labelStyle: { fill: '#a1a1aa', fontSize: 10, fontFamily: 'ui-monospace, monospace' },
    labelBgStyle: { fill: '#09090b', fillOpacity: 0.88 },
    labelBgPadding: [5, 3] as [number, number],
    labelBgBorderRadius: 4,
  }))

  return { nodes, edges }
}

interface GraphPanelProps {
  graph: GraphPayload | null
  activeTraversal: TraversalMeta | null
  traversalSeq: number
  onResetHighlight: () => void
}

function GraphCanvas({
  graph,
  activeTraversal,
  traversalSeq,
  onResetHighlight,
}: GraphPanelProps) {
  const { fitView } = useReactFlow()
  const base = useMemo(() => (graph ? layoutGraph(graph) : { nodes: [], edges: [] }), [graph])

  const [startIds, setStartIds] = useState<Set<string>>(new Set())
  const [activeNodeIds, setActiveNodeIds] = useState<Set<string>>(new Set())
  const [activeEdgeIds, setActiveEdgeIds] = useState<Set<string>>(new Set())
  const [errorNodeIds, setErrorNodeIds] = useState<Set<string>>(new Set())
  const [errorEdges, setErrorEdges] = useState<Edge[]>([])
  const [errorBanner, setErrorBanner] = useState<string | null>(null)
  const [stepProgress, setStepProgress] = useState<string | null>(null)

  const timersRef = useRef<number[]>([])

  const clearTimers = () => {
    for (const id of timersRef.current) window.clearTimeout(id)
    timersRef.current = []
  }

  const clearHighlights = () => {
    clearTimers()
    setStartIds(new Set())
    setActiveNodeIds(new Set())
    setActiveEdgeIds(new Set())
    setErrorNodeIds(new Set())
    setErrorEdges([])
    setErrorBanner(null)
    setStepProgress(null)
  }

  // Fit view smoothly when switching schema/instance mode
  useEffect(() => {
    if (!graph) return
    const t = window.setTimeout(() => {
      fitView({ padding: 0.16, duration: 350 })
    }, 50)
    return () => window.clearTimeout(t)
  }, [graph, fitView])

  // Step-by-step live traversal animation (350ms per hop)
  useEffect(() => {
    clearTimers()
    if (!activeTraversal || !graph) {
      const resetTimer = window.setTimeout(() => clearHighlights(), 0)
      timersRef.current.push(resetTimer)
      return () => clearTimers()
    }

    const matchNodeIds = (schemaClassId: string): string[] => {
      if (graph.mode === 'schema') {
        return graph.nodes.some((n) => n.id === schemaClassId) ? [schemaClassId] : []
      }
      return graph.nodes
        .filter((n) => n.id === schemaClassId || n.rdfType === schemaClassId)
        .map((n) => n.id)
    }

    const matchEdgeIds = (predicate: string, exactEdgeId?: string | null): string[] => {
      if (graph.mode === 'schema' && exactEdgeId) {
        return graph.edges.some((e) => e.id === exactEdgeId) ? [exactEdgeId] : []
      }
      return graph.edges.filter((e) => e.predicate === predicate).map((e) => e.id)
    }

    // Step 0: Reset previous highlights and illuminate starting node(s)
    const initialStarts = new Set<string>()
    for (const s of activeTraversal.start_nodes) {
      for (const id of matchNodeIds(s)) initialStarts.add(id)
    }
    const initTimer = window.setTimeout(() => {
      setActiveNodeIds(new Set())
      setActiveEdgeIds(new Set())
      setErrorNodeIds(new Set())
      setErrorEdges([])
      setErrorBanner(null)
      setStartIds(initialStarts)
      setStepProgress(
        activeTraversal.steps.length > 0
          ? `Hop 0 / ${activeTraversal.steps.length}`
          : activeTraversal.is_error
            ? 'SPARQL Error'
            : null,
      )
    }, 0)
    timersRef.current.push(initTimer)

    const HOP_MS = 350
    activeTraversal.steps.forEach((step, idx) => {
      const timer = window.setTimeout(() => {
        setStepProgress(`Hop ${idx + 1} / ${activeTraversal.steps.length}: ${step.predicate}`)
        if (step.valid) {
          const eIds = matchEdgeIds(step.predicate, step.edge_id)
          const srcIds = matchNodeIds(step.source)
          const tgtIds = matchNodeIds(step.target)

          setActiveEdgeIds((prev) => new Set([...prev, ...eIds]))
          setActiveNodeIds((prev) => new Set([...prev, ...srcIds, ...tgtIds]))
        } else {
          // Flash invalid source/target or inject dashed red error edge
          const srcIds = matchNodeIds(step.source)
          const tgtIds = matchNodeIds(step.target)
          setErrorNodeIds((prev) => new Set([...prev, ...srcIds, ...tgtIds]))

          if (srcIds.length > 0 && tgtIds.length > 0) {
            setErrorEdges((prev) => [
              ...prev,
              {
                id: `err-${idx}-${step.predicate}`,
                source: srcIds[0],
                target: tgtIds[0],
                label: `✕ ${step.predicate}`,
                animated: true,
                type: 'smoothstep',
                style: { stroke: '#f43f5e', strokeWidth: 2.5, strokeDasharray: '6 4' },
                labelStyle: {
                  fill: '#fda4af',
                  fontSize: 10,
                  fontWeight: 600,
                  fontFamily: 'ui-monospace, monospace',
                },
                labelBgStyle: { fill: '#4c0519', fillOpacity: 0.95 },
                labelBgPadding: [6, 3] as [number, number],
                labelBgBorderRadius: 4,
              },
            ])
          }
        }
      }, (idx + 1) * HOP_MS)
      timersRef.current.push(timer)
    })

    if (activeTraversal.is_error) {
      const errTimer = window.setTimeout(
        () => {
          setErrorBanner(
            activeTraversal.error_message ||
              activeTraversal.invalid_edges[0]?.reason ||
              'SPARQL query error detected',
          )
          // Briefly flash existing edges red if syntax error with no invalid edge nodes
          if (activeTraversal.invalid_edges.length === 0 && initialStarts.size > 0) {
            setErrorNodeIds(new Set(initialStarts))
          }
        },
        Math.max(1, activeTraversal.steps.length) * HOP_MS,
      )
      timersRef.current.push(errTimer)
    }

    return () => clearTimers()
  }, [activeTraversal, traversalSeq, graph])

  const hasHighlight =
    startIds.size > 0 ||
    activeNodeIds.size > 0 ||
    activeEdgeIds.size > 0 ||
    errorNodeIds.size > 0 ||
    errorBanner !== null

  const renderedNodes = useMemo<RdfFlowNode[]>(() => {
    return base.nodes.map((node) => {
      let highlight: RdfNodeData['highlight'] = 'idle'
      if (errorNodeIds.has(node.id)) {
        highlight = 'error'
      } else if (startIds.has(node.id)) {
        highlight = 'start'
      } else if (activeNodeIds.has(node.id)) {
        highlight = 'active'
      } else if (hasHighlight) {
        highlight = 'dimmed'
      }
      return { ...node, data: { ...node.data, highlight } }
    })
  }, [base.nodes, startIds, activeNodeIds, errorNodeIds, hasHighlight])

  const renderedEdges = useMemo<Edge[]>(() => {
    const styled = base.edges.map((edge) => {
      const isActive = activeEdgeIds.has(edge.id)
      if (isActive) {
        return {
          ...edge,
          animated: true,
          style: {
            stroke: '#22d3ee',
            strokeWidth: 2.6,
            filter: 'drop-shadow(0 0 6px rgba(34, 211, 238, 0.7))',
          },
          markerEnd: {
            type: MarkerType.ArrowClosed,
            color: '#34d399',
            width: 18,
            height: 18,
          },
          labelStyle: {
            fill: '#67e8f9',
            fontSize: 10.5,
            fontWeight: 600,
            fontFamily: 'ui-monospace, monospace',
          },
          labelBgStyle: { fill: '#083344', fillOpacity: 0.95 },
        }
      }
      return {
        ...edge,
        animated: false,
        style: {
          stroke: '#3f3f46',
          strokeWidth: 1.4,
          opacity: hasHighlight ? 0.25 : 0.9,
        },
        labelStyle: {
          fill: '#a1a1aa',
          fontSize: 10,
          fontFamily: 'ui-monospace, monospace',
          opacity: hasHighlight ? 0.3 : 1,
        },
      }
    })
    return [...styled, ...errorEdges]
  }, [base.edges, activeEdgeIds, errorEdges, hasHighlight])

  return (
    <section className="relative h-full w-full bg-zinc-950">
      <ReactFlow
        nodes={renderedNodes}
        edges={renderedEdges}
        nodeTypes={NODE_TYPES}
        fitView
        fitViewOptions={{ padding: 0.16 }}
        minZoom={0.25}
        maxZoom={2}
        proOptions={{ hideAttribution: true }}
      >
        <Background
          variant={BackgroundVariant.Dots}
          gap={20}
          size={1}
          color="#27272a"
        />
        <Controls position="bottom-right" />
      </ReactFlow>

      {/* Top-right controls & traversal status */}
      <div className="absolute top-3 right-3 z-10 flex items-center gap-2">
        {stepProgress && (
          <div className="px-2.5 py-1 rounded-md bg-zinc-900/90 border border-cyan-500/40 text-[11px] font-mono text-cyan-300 shadow-lg backdrop-blur">
            {stepProgress}
          </div>
        )}
        <button
          type="button"
          onClick={() => {
            clearHighlights()
            onResetHighlight()
          }}
          disabled={!hasHighlight}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md bg-zinc-900/90 border border-zinc-700/80 text-xs font-medium text-zinc-200 hover:border-cyan-500/60 hover:text-cyan-200 disabled:opacity-40 disabled:cursor-not-allowed shadow-lg backdrop-blur transition-colors cursor-pointer"
        >
          <RotateCcw className="w-3.5 h-3.5" />
          Reset Highlight
        </button>
      </div>

      {/* Error / Hallucination flash banner */}
      {errorBanner && (
        <div className="absolute top-3 left-3 right-44 z-10 flex items-center gap-2 px-3 py-2 rounded-lg bg-rose-950/90 border border-rose-500/60 text-xs text-rose-200 shadow-lg backdrop-blur">
          <AlertTriangle className="w-4 h-4 text-rose-400 shrink-0" />
          <span className="font-mono truncate" title={errorBanner}>
            {errorBanner}
          </span>
        </div>
      )}

      {/* Compact Legend */}
      <div className="absolute bottom-3 left-3 z-10 flex flex-wrap items-center gap-3 px-3 py-1.5 rounded-lg bg-zinc-900/90 border border-zinc-800 text-[11px] text-zinc-400 shadow-lg backdrop-blur">
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm border border-cyan-400 bg-cyan-500/30" />
          Start
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm border border-emerald-400 bg-emerald-500/30" />
          Traversed
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm border border-rose-500 bg-rose-500/30" />
          Error / Hallucinated
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="w-2.5 h-2.5 rounded-sm border border-dashed border-zinc-600 bg-zinc-950" />
          Literal
        </span>
      </div>
    </section>
  )
}

export function GraphPanel(props: GraphPanelProps) {
  return (
    <ReactFlowProvider>
      <GraphCanvas {...props} />
    </ReactFlowProvider>
  )
}
