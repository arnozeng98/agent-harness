import { describe, expect, it } from 'vitest';
import { searchDocuments } from '../src/worker/data/ops-data';
import { createIncident } from '../src/worker/tools/create-incident';
import { getServiceStatus } from '../src/worker/tools/get-service-status';
import { searchKnowledgeBase } from '../src/worker/tools/search-knowledge-base';
import { loadDataset } from './helpers';

describe('search_knowledge_base', () => {
  const { docs } = loadDataset();

  it.each([
    ['auth-service latency', 'kb-003'],
    ['notification email provider down', 'kb-004'],
    ['incident severity levels', 'kb-001'],
    ['database failover', 'kb-007'],
  ])('ranks the most relevant document first for "%s"', (query, expected) => {
    expect(searchDocuments(docs, query, 3)[0]?.id).toBe(expected);
  });

  it('returns nothing for stopword-only or unrelated queries', () => {
    expect(searchDocuments(docs, 'the and of', 3)).toEqual([]);
    expect(searchDocuments(docs, 'kubernetes', 3)).toEqual([]);
  });

  it('validates input strictly and applies defaults', () => {
    expect(searchKnowledgeBase.input.parse({ query: '  auth  ' })).toEqual({ query: 'auth', limit: 3 });
    expect(searchKnowledgeBase.input.safeParse({ query: 'a' }).success).toBe(false);
    expect(searchKnowledgeBase.input.safeParse({ query: 'auth', limit: 50 }).success).toBe(false);
    expect(searchKnowledgeBase.input.safeParse({ query: 'auth', extra: true }).success).toBe(false);
  });
});

describe('tool input schemas', () => {
  it('get_service_status requires a lowercase slug', () => {
    expect(getServiceStatus.input.safeParse({ service_name: 'auth-service' }).success).toBe(true);
    expect(getServiceStatus.input.safeParse({ service_name: 'Auth Service' }).success).toBe(false);
    expect(getServiceStatus.input.safeParse({}).success).toBe(false);
  });

  it('create_incident validates title, description and severity', () => {
    const valid = { title: 'auth-service: slow logins', description: 'p95 latency 1.8s since 03:40 UTC', severity: 'high' };
    expect(createIncident.input.safeParse(valid).success).toBe(true);
    expect(createIncident.input.safeParse({ ...valid, severity: 'sev1' }).success).toBe(false);
    expect(createIncident.input.safeParse({ ...valid, title: 'x' }).success).toBe(false);
    expect(createIncident.input.safeParse({ ...valid, description: '' }).success).toBe(false);
  });
});
