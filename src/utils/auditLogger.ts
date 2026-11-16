import { queryDb } from '@/utils/db';

export interface SecurityAuditEvent {
  actorId?: string | null;
  actorName?: string | null;
  action: string;
  entity: string;
  entityId?: string | null;
  details?: Record<string, any>;
  ipAddress?: string | null;
}

// Redact known sensitive keys to prevent secret leakage in audit logs
const SENSITIVE_KEYS = new Set([
  'password',
  'token',
  'access_token',
  'refresh_token',
  'secret',
  'apiKey',
  'api_key',
  'service_role',
  'credit_card',
  'card_number',
  'cvv',
  'authorization'
]);

export function sanitizeAuditDetails(details?: Record<string, any>): Record<string, any> {
  if (!details || typeof details !== 'object') return {};
  const sanitized: Record<string, any> = {};

  for (const [key, val] of Object.entries(details)) {
    if (SENSITIVE_KEYS.has(key.toLowerCase())) {
      sanitized[key] = '[REDACTED]';
    } else if (typeof val === 'object' && val !== null) {
      sanitized[key] = sanitizeAuditDetails(val);
    } else {
      sanitized[key] = val;
    }
  }

  return sanitized;
}

/**
 * Log a structured security or administrative event into the audit_logs table.
 * Fails safely so audit failures never disrupt customer transactions.
 */
export async function logSecurityEvent(event: SecurityAuditEvent): Promise<void> {
  try {
    const cleanDetails = sanitizeAuditDetails(event.details);
    if (event.ipAddress) {
      cleanDetails.client_ip = event.ipAddress;
    }

    await queryDb(
      `INSERT INTO audit_logs (actor_id, actor_name, action, entity, entity_id, details, created_at)
       VALUES ($1, $2, $3, $4, $5, $6, NOW())`,
      [
        event.actorId || null,
        event.actorName || 'System',
        event.action.slice(0, 100),
        event.entity.slice(0, 100),
        event.entityId ? String(event.entityId).slice(0, 100) : null,
        JSON.stringify(cleanDetails)
      ]
    );
  } catch (err: any) {
    // Non-blocking warning: Audit logging must never take down the request flow
    console.warn('[AUDIT_LOG_WARNING] Could not persist security event:', err?.message || err);
  }
}
