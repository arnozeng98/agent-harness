import { createIncident } from './create-incident';
import { getServiceStatus } from './get-service-status';
import { ToolRegistry, type ToolDefinition } from './registry';
import { searchKnowledgeBase } from './search-knowledge-base';

export const defaultTools: ToolDefinition[] = [searchKnowledgeBase, getServiceStatus, createIncident] as ToolDefinition[];

export function createToolRegistry(): ToolRegistry {
  return new ToolRegistry(defaultTools);
}
