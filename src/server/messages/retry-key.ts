export async function uuidFromParts(prefix: string, parts: readonly string[]): Promise<string> {
  const input = new TextEncoder().encode(`${prefix}${parts.join('\u001f')}`);
  const bytes = new Uint8Array(await crypto.subtle.digest('SHA-256', input)).slice(0, 16);
  bytes[6] = (bytes[6]! & 0x0f) | 0x50;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

export function createBroadcastRetryKey(...parts: string[]): Promise<string> {
  return uuidFromParts('line-harness:broadcast:', parts);
}

export function scenarioStepRetryKey(input: {
  friendScenarioId: string;
  stepId: string;
  scheduledAt: string | null;
}): Promise<string> {
  return uuidFromParts('linecast:scenario-step:', [input.friendScenarioId, input.stepId, input.scheduledAt ?? '']);
}
