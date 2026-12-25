import { z } from 'zod';
import { searchDocuments } from '../data/ops-data';
import { defineTool } from './registry';

export const searchKnowledgeBase = defineTool({
  name: 'search_knowledge_base',
  description:
    'Search internal operations documentation (runbooks, incident policies, escalation rules). Returns the most relevant documents with their full text.',
  input: z
    .object({
      query: z.string().trim().min(2).max(200).describe('Keywords or a question, e.g. "auth-service latency runbook"'),
      limit: z.number().int().min(1).max(5).default(3).describe('Maximum number of documents to return'),
    })
    .strict(),
  output: z.object({
    query: z.string(),
    results: z.array(
      z.object({ id: z.string(), title: z.string(), category: z.string(), score: z.number().positive(), content: z.string() }),
    ),
  }),
  requiresApproval: false,
  async execute({ query, limit }, ctx) {
    const docs = await ctx.data.listKbDocuments();
    return { query, results: searchDocuments(docs, query, limit) };
  },
});
