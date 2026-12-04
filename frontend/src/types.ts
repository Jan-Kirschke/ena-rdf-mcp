export type GraphMode = 'schema' | 'instance'

export interface ApiGraphNode {
  id: string
  label: string
  kind: 'class' | 'taxon' | 'literal' | 'instance'
  subtitle?: string
  count?: number
  rdfType?: string
}

export interface ApiGraphEdge {
  id: string
  source: string
  target: string
  label: string
  predicate: string
}

export interface GraphPayload {
  mode: GraphMode
  nodes: ApiGraphNode[]
  edges: ApiGraphEdge[]
}

export interface TraversalStep {
  source: string
  predicate: string
  target: string
  valid: boolean
  edge_id?: string | null
}

export interface InvalidEdge {
  source: string
  predicate: string
  target: string
  reason: string
}

export interface TraversalMeta {
  start_nodes: string[]
  steps: TraversalStep[]
  visited_nodes: string[]
  visited_predicates: string[]
  invalid_edges: InvalidEdge[]
  is_error: boolean
  error_message: string | null
}

export interface ToolTrace {
  runId: string
  tool: string
  args: Record<string, unknown>
  status: 'running' | 'success' | 'error'
  outputPreview?: string
  errorMessage?: string | null
  traversal?: TraversalMeta | null
}

export interface ChatMessage {
  id: string
  role: 'user' | 'assistant'
  content: string
  tools?: ToolTrace[]
  isStreaming?: boolean
}
