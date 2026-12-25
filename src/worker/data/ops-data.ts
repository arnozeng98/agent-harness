import type { Incident, KbDocument, Service, Severity } from '../../shared/types';

export interface NewIncident {
  title: string;
  description: string;
  severity: Severity;
  runId: string | null;
  /** Makes creation safe to retry: the same key always maps to the same incident. */
  idempotencyKey: string;
}

/** Mock "external systems" the tools talk to: status API, knowledge base and incident tracker. */
export interface OpsData {
  listServices(): Promise<Service[]>;
  getService(name: string): Promise<Service | null>;
  listKbDocuments(): Promise<KbDocument[]>;
  createIncident(input: NewIncident): Promise<{ incident: Incident; created: boolean }>;
  listIncidents(limit?: number): Promise<Incident[]>;
}

export function newIncidentId(): string {
  return `INC-${crypto.randomUUID().slice(0, 8).toUpperCase()}`;
}

export interface KbSearchHit {
  id: string;
  title: string;
  category: string;
  score: number;
  content: string;
}

const STOPWORDS = new Set(['the', 'and', 'for', 'how', 'what', 'with', 'our', 'is', 'to', 'of', 'a', 'an', 'in', 'on', 'do', 'i', 'it', 'me', 'my', 'we', 'about']);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9-]+/)
    .filter((t) => t.length > 1 && !STOPWORDS.has(t));
}

/** Simple keyword relevance: tag hits weigh most, then title, then body occurrences. */
export function searchDocuments(docs: KbDocument[], query: string, limit: number): KbSearchHit[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  return docs
    .map((doc) => {
      const title = doc.title.toLowerCase();
      const body = doc.content.toLowerCase();
      const tags = doc.tags.map((t) => t.toLowerCase());
      let score = 0;
      for (const term of terms) {
        if (tags.includes(term)) score += 3;
        if (title.includes(term)) score += 2;
        score += Math.min(body.split(term).length - 1, 3);
      }
      return { id: doc.id, title: doc.title, category: doc.category, score, content: doc.content };
    })
    .filter((hit) => hit.score > 0)
    .sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    .slice(0, limit);
}
