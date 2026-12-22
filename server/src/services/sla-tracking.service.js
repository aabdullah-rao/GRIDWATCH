import db from '../config/data-source.js';
import { calculateSlaDeadline, evaluateSlaDeadline } from '../modules/outages/services/sla.service.js';
import { notifyBreach } from './notification.service.js';
import { writeAudit } from './audit.service.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { fields, fail } from '../validators/work-order.validator.js';

export async function policies(user, body) {
  return db.transaction(async m => {
    if (user.role.role_name !== 'Administrator' ||
        !await hasRoleGrant(m, user.user_id, 'sla.configure', 'Administrator', true)) fail(403);
    if (body !== undefined) {
      fields(body, ['priority','severity','response_minutes','restoration_minutes','warning_minutes']);
      const { priority, severity, response_minutes: response, restoration_minutes: restoration, warning_minutes: warning } = body;
      if (!['low','medium','high','critical'].includes(priority) ||
          !['minor','moderate','major','critical'].includes(severity) ||
          ![response,restoration,warning].every(n => Number.isInteger(n) && n > 0 && n <= 32768) ||
          warning > Math.min(response,restoration)) fail();
      const [row] = await m.query(`INSERT INTO sla_policies
        (priority,severity,response_minutes,restoration_minutes,warning_minutes,published_by)
        VALUES ($1,$2,$3,$4,$5,$6) RETURNING policy_id`,
      [priority,severity,response,restoration,warning,user.user_id]);
      await writeAudit(m, { actorId: user.user_id, action: 'sla.configure', policyId: row.policy_id });
    }
    return m.query(`SELECT DISTINCT ON(priority,severity) policy_id,priority,severity,response_minutes,
      restoration_minutes,warning_minutes,published_at FROM sla_policies ORDER BY priority,severity,policy_id DESC`);
  });
}

// The caller already holds the outage lock. Policy rows are append-only.
export async function trackClassification(m, id) {
  const [policy] = await m.query(`SELECT p.policy_id,p.response_minutes,p.restoration_minutes,o.reported_at
    FROM outages o JOIN sla_policies p USING(priority,severity)
    WHERE o.outage_id=$1 AND o.current_status='Classified' ORDER BY policy_id DESC LIMIT 1`, [id]);
  if (!policy) return;
  const start = policy.reported_at.toISOString();
  for (const milestone of ['response','restoration']) {
    const result = calculateSlaDeadline(start, policy[milestone + '_minutes']);
    if (!result.success) throw new Error('Invalid SLA deadline.');
    await m.query(`INSERT INTO sla_tracking(outage_id,policy_id,milestone,started_at,deadline)
      VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`, [id,policy.policy_id,milestone,start,result.data.deadline]);
  }
}

export async function completeMilestone(m, id, milestone) {
  const source = milestone === 'response'
    ? "(SELECT min(changed_at) FROM outage_status_history WHERE outage_id=$1 AND to_status='Response In Progress')"
    : "(SELECT actual_restoration_at FROM outages WHERE outage_id=$1 AND current_status='Restored' AND restoration_approved_at IS NOT NULL)";
  await m.query(`UPDATE sla_tracking SET completed_at=${source}
    WHERE outage_id=$1 AND milestone=$2 AND completed_at IS NULL`, [id,milestone]);
}

// Each claim, the permanent detection timestamp and inbox delivery commit together.
export function detectBreaches() {
  return db.transaction(async m => {
    const rows = await m.query(`WITH due AS (
      SELECT t.outage_id,t.milestone FROM sla_tracking t JOIN outages o USING(outage_id)
      WHERE t.breach_detected_at IS NULL AND o.archived_at IS NULL AND o.current_status<>'Cancelled'
        AND t.deadline < date_trunc('milliseconds',clock_timestamp())
        AND (t.completed_at IS NULL OR t.completed_at>t.deadline)
      ORDER BY t.deadline,t.outage_id,t.milestone LIMIT 100 FOR UPDATE OF o,t SKIP LOCKED
    ), detected AS (
      UPDATE sla_tracking t SET breach_detected_at=clock_timestamp() FROM due
      WHERE t.outage_id=due.outage_id AND t.milestone=due.milestone AND t.breach_detected_at IS NULL
      RETURNING t.outage_id,t.milestone
    ) SELECT * FROM detected`);
    for (const row of rows) await notifyBreach(m, row.outage_id, row.milestone);
    return rows.length;
  });
}

export function startMonitor() {
  let stopped = false;
  let timer;
  async function scan() {
    try {
      while (!stopped && await detectBreaches() === 100) { /* drain overdue pages */ }
    } catch { console.error('SLA scan failed. Retrying on the next interval.'); }
    if (!stopped) timer = setTimeout(scan, 30000);
  }
  void scan();
  return () => { stopped = true; clearTimeout(timer); };
}

export function state(row, now) {
  if (row.cancelled && !row.completed_at) return 'Cancelled';
  const evaluated = evaluateSlaDeadline(row.deadline.toISOString(), (row.completed_at ?? now).toISOString());
  if (!evaluated.success) throw new Error('Invalid SLA timestamp.');
  if (evaluated.data.exceeded) return 'Breached';
  if (row.completed_at) return 'Met';
  return row.deadline - now <= row.warning_minutes * 60000 ? 'Approaching' : 'Pending';
}
