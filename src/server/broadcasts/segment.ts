import { db } from 'void/db';
import { rawSql } from '../mileage/raw';
import type { BroadcastRow } from './repo';

export type SegmentRuleType = 'tag_exists' | 'tag_not_exists' | 'metadata_equals' | 'metadata_not_equals' | 'ref_code' | 'is_following';

export interface SegmentRule {
  type: SegmentRuleType;
  value: string | boolean | { key: string; value: string };
}

export interface SegmentCondition {
  operator: 'AND' | 'OR';
  rules: SegmentRule[];
}

export interface SqlPart {
  where: string;
  bindings: unknown[];
}

function isMetadataValue(value: unknown): value is { key: string; value: string } {
  return (
    typeof value === 'object' &&
    value !== null &&
    typeof (value as { key?: unknown }).key === 'string' &&
    typeof (value as { value?: unknown }).value === 'string'
  );
}

export function buildSegmentWhere(condition: SegmentCondition): SqlPart {
  if (!condition || typeof condition !== 'object' || !Array.isArray(condition.rules)) {
    throw new Error('conditions with operator and rules array is required');
  }
  const bindings: unknown[] = [];
  const clauses: string[] = [];
  for (const rule of condition.rules) {
    switch (rule?.type) {
      case 'tag_exists':
      case 'tag_not_exists': {
        if (typeof rule.value !== 'string') throw new Error(`${rule.type} rule requires a string tag ID value`);
        const not = rule.type === 'tag_not_exists' ? 'NOT ' : '';
        clauses.push(`${not}EXISTS (SELECT 1 FROM friend_tags ft WHERE ft.friend_id = f.id AND ft.tag_id = ?)`);
        bindings.push(rule.value);
        break;
      }
      case 'metadata_equals': {
        if (!isMetadataValue(rule.value)) throw new Error('metadata_equals rule requires { key: string; value: string }');
        clauses.push('json_extract(f.metadata, ?) = ?');
        bindings.push(`$.${rule.value.key}`, rule.value.value);
        break;
      }
      case 'metadata_not_equals': {
        if (!isMetadataValue(rule.value)) throw new Error('metadata_not_equals rule requires { key: string; value: string }');
        clauses.push('(json_extract(f.metadata, ?) IS NULL OR json_extract(f.metadata, ?) != ?)');
        bindings.push(`$.${rule.value.key}`, `$.${rule.value.key}`, rule.value.value);
        break;
      }
      case 'ref_code': {
        if (typeof rule.value !== 'string') throw new Error('ref_code rule requires a string value');
        clauses.push('f.ref_code = ?');
        bindings.push(rule.value);
        break;
      }
      case 'is_following': {
        if (typeof rule.value !== 'boolean') throw new Error('is_following rule requires a boolean value');
        clauses.push('f.is_following = ?');
        bindings.push(rule.value ? 1 : 0);
        break;
      }
      default:
        throw new Error(`Unknown segment rule type: ${String((rule as { type?: unknown })?.type)}`);
    }
  }
  const separator = condition.operator === 'AND' ? ' AND ' : ' OR ';
  return { where: `(${clauses.length > 0 ? clauses.join(separator) : '1=1'})`, bindings };
}

export function isValidSegmentCondition(condition: unknown): condition is SegmentCondition {
  try {
    buildSegmentWhere(condition as SegmentCondition);
    return (condition as SegmentCondition).operator === 'AND' || (condition as SegmentCondition).operator === 'OR';
  } catch {
    return false;
  }
}

export interface AudienceRow {
  id: string;
  line_user_id: string;
  display_name: string | null;
}

function joinParts(parts: SqlPart[]): SqlPart {
  return { where: parts.map((p) => p.where).join(' AND '), bindings: parts.flatMap((p) => p.bindings) };
}

export function accountPart(lineAccountId: string | null, strict: boolean): SqlPart | null {
  if (lineAccountId) return { where: 'f.line_account_id = ?', bindings: [lineAccountId] };
  return strict ? { where: 'f.line_account_id IS NULL', bindings: [] } : null;
}

export async function selectAudience(parts: SqlPart[]): Promise<AudienceRow[]> {
  const { where, bindings } = joinParts(parts);
  return db.all<AudienceRow>(
    rawSql(`SELECT f.id, f.line_user_id, f.display_name FROM friends f WHERE ${where} ORDER BY f.created_at ASC, f.id ASC`, bindings),
  );
}

export async function countAudience(parts: SqlPart[]): Promise<{ total: number; missingName: number }> {
  const { where, bindings } = joinParts(parts);
  const row = await db.get<{ total: number; missing_name: number | null }>(
    rawSql(
      `SELECT COUNT(*) AS total,
              SUM(CASE WHEN f.display_name IS NULL OR trim(f.display_name) = '' THEN 1 ELSE 0 END) AS missing_name
         FROM friends f WHERE ${where}`,
      bindings,
    ),
  );
  return { total: Number(row?.total ?? 0), missingName: Number(row?.missing_name ?? 0) };
}

export const FOLLOWING: SqlPart = { where: 'f.is_following = 1', bindings: [] };

export function tagPart(tagId: string): SqlPart {
  return { where: 'EXISTS (SELECT 1 FROM friend_tags ft WHERE ft.friend_id = f.id AND ft.tag_id = ?)', bindings: [tagId] };
}

export function queuedAudienceParts(broadcast: Pick<BroadcastRow, 'segmentConditions' | 'lineAccountId' | 'targetType' | 'targetTagId'>): SqlPart[] {
  const parts: SqlPart[] = [FOLLOWING];
  const account = accountPart(broadcast.lineAccountId, true);
  if (account) parts.push(account);
  if (broadcast.segmentConditions) parts.push(buildSegmentWhere(JSON.parse(broadcast.segmentConditions) as SegmentCondition));
  if (broadcast.targetType === 'tag' && broadcast.targetTagId) parts.push(tagPart(broadcast.targetTagId));
  return parts;
}

export function personalizedAudienceParts(broadcast: Pick<BroadcastRow, 'lineAccountId' | 'targetType' | 'targetTagId'>): SqlPart[] | null {
  const parts: SqlPart[] = [FOLLOWING];
  const account = accountPart(broadcast.lineAccountId, false);
  if (account) parts.push(account);
  if (broadcast.targetType === 'tag') {
    if (!broadcast.targetTagId) return null;
    parts.push(tagPart(broadcast.targetTagId));
  }
  return parts;
}

export function markerConditions(broadcast: Pick<BroadcastRow, 'targetType' | 'targetTagId'>): SegmentCondition {
  return broadcast.targetType === 'tag' && broadcast.targetTagId
    ? {
        operator: 'AND',
        rules: [
          { type: 'is_following', value: true },
          { type: 'tag_exists', value: broadcast.targetTagId },
        ],
      }
    : { operator: 'AND', rules: [{ type: 'is_following', value: true }] };
}
