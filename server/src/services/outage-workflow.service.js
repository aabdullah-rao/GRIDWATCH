import { trackClassification } from './sla-tracking.service.js';
import { IsNull } from 'typeorm';
import { outageScopes } from '../config/outage-scopes.js';
import { isValidId } from '../utils/id.js';
import { hasRoleGrant } from './transaction-permission.service.js';
import { requireOutageOwner } from './record-authorization.service.js';

const agent = 'Consumer-Service Agent';
const dispatcher = 'Dispatcher';

function fail(status) {
  throw Object.assign(new Error('Outage operation rejected.'), { status });
}

async function resources(manager, areas, kind, outageId, id) {
  const asset = kind === 'assets';
  const key = asset ? 'a.asset_id' : 'z.zone_id';
  const label = asset ? 'a.asset_tag' : "s.area_code || ' / ' || z.zone_name";
  const link = asset ? 'outage_affected_assets' : 'outage_affected_zones';
  const column = asset ? 'asset_id' : 'zone_id';
  return manager.query(`SELECT ${key} AS id, ${label} AS label,
    EXISTS (SELECT 1 FROM ${link} l WHERE l.outage_id=$2 AND l.${column}=${key}) AS linked
    FROM zones z JOIN service_areas s ON s.service_area_id=z.service_area_id
    ${asset ? "JOIN assets a ON a.zone_id=z.zone_id AND a.archived_at IS NULL AND a.asset_status='active'" : ''}
    WHERE s.is_active AND z.is_active AND s.service_area_id=ANY($1::bigint[])
    ${id ? 'AND ' + key + '=$3 FOR SHARE' : 'ORDER BY label, id'}`,
  id ? [areas, outageId, id] : [areas, outageId]);
}

// One instance per request. Recheck the scope, version and live grants under
// locks at commit even after the controller has accepted its read snapshot.
export function workflow(actor, id, operation, expected, db, audit) {
  const role = actor.role.role_name;
  const uid = actor.user_id;
  const scope = Symbol('outage workflow');
  const grant = { allowed: true, scope };
  const owner = role === agent;
  const policy = outageScopes.get(uid);
  const areas = policy?.areas ?? [];
  const association = operation === 'associate';
  const rules = {
    submitReport: [agent, 'New', 'submit_report', 'Reported'],
    review: [dispatcher, 'Reported', 'classify', 'Under Review'],
    classify: [dispatcher, 'Under Review', 'classify', 'Classified'],
    assessment: [dispatcher, 'Under Review', 'update_priority_severity'],
    associate: [role, owner ? 'New' : 'Under Review', 'associate_affected_resources'],
  };
  const rule = rules[operation];
  if (!isValidId(id)) fail(400);
  if (!owner && (role !== dispatcher || !policy?.outages.includes(id))) fail(403);
  if (operation !== 'options' && (!rule || rule[0] !== role)) fail(403);
  if (association && !areas.length) fail(403);

  async function snapshot(m, lock, target) {
    const keys = ['outages.read'];
    if (rule) keys.push('outages.' + rule[2]);
    if (target) keys.push(target.resource === 'assets' ? 'assets.read' : 'service_areas.read');
    for (const key of keys) {
      if (!await hasRoleGrant(m, uid, key, role, lock)) fail(403);
    }
    const row = await m.findOne('Outage', {
      select: { outage_id: true, current_status: true, version: true, priority: true, severity: true },
      where: { outage_id: id, archived_at: IsNull(), ...(owner ? { reported_by: uid } : {}) },
      ...(lock ? { lock: { mode: 'pessimistic_write' } } : {}),
    });
    if (!row) fail(404);
    if (owner) await requireOutageOwner(m, actor, id);
    if (rule && (row.current_status !== rule[1] || expected !== '"' + row.version + '"')) fail(409);
    if (target) {
      const [resource] = await resources(m, areas, target.resource, id, target.resourceId);
      if (!resource) fail(404);
      if (resource.linked) fail(409);
    }
    return row;
  }

  const read = target => db.transaction('REPEATABLE READ', async m => {
    const row = await snapshot(m, false, target);
    return { status: row.current_status, token: row.version, outageExists: true, resourceExists: true, linked: false };
  });

  async function commit(token, transition, assessment, target) {
    return db.transaction(async m => {
      const row = await snapshot(m, true, target);
      if (token !== row.version) fail(409);
      const patch = { updated_at: () => 'clock_timestamp()', version: () => 'version + 1' };
      if (transition) {
        if (transition.from_status !== row.current_status || transition.to_status !== rule[3] ||
            transition.acted_by !== uid) fail(403);
        patch.current_status = transition.to_status;
      }
      if (assessment) {
        if (operation !== 'assessment') fail(403);
        patch.priority = assessment.priority;
        patch.severity = assessment.severity;
      }
      const result = await m.update('Outage', { outage_id: id, version: token }, patch);
      if (result.affected !== 1) fail(409);
      if (transition) await m.insert('OutageStatusHistory', {
        outage_id: id, changed_by: uid, from_status: row.current_status,
        to_status: transition.to_status, change_reason: transition.reason, changed_at: () => 'clock_timestamp()',
      });
      if (operation === 'classify') await trackClassification(m, id);
      let action = operation === 'review' ? 'start_review' : rule[2];
      if (target) {
        const asset = target.resource === 'assets';
        action = asset ? 'associate_asset' : 'associate_zone';
        await m.insert(asset ? 'OutageAffectedAsset' : 'OutageAffectedZone',
          { outage_id: id, [asset ? 'asset_id' : 'zone_id']: target.resourceId });
      }
      if (await audit(m, { action: 'outages.' + action, actorId: uid, outageId: id }) !== true) {
        throw new Error('Audit failed.');
      }
      return 'committed';
    });
  }

  function check(target, token) {
    if (token !== scope || target.outageId !== id || !association) fail(403);
  }
  const adapter = {
    isValidId,
    read(target, token) { check(target, token); return read(target); },
    commit(target, revision, user, token) {
      check(target, token);
      if (user !== uid) fail(403);
      return commit(revision, null, null, target);
    },
  };
  const transitionAllowed = (user, key, from, to, assessment) =>
    user === actor && key === id && from === rule[1] && to === rule[3] && !assessment;
  const save = (key, revision, change) => commit(revision, change);
  return {
    isValidId,
    options: () => db.transaction('REPEATABLE READ', async m => {
      const row = await snapshot(m, false);
      const choices = {};
      if (areas.length && row.current_status === rules.associate[1] &&
          await hasRoleGrant(m, uid, 'outages.associate_affected_resources', role)) {
        for (const [kind, permission] of [['zones', 'service_areas.read'], ['assets', 'assets.read']]) {
          if (await hasRoleGrant(m, uid, permission, role)) {
            choices[kind] = (await resources(m, areas, kind, id)).filter(item => !item.linked);
          }
        }
      }
      return { ...row, choices };
    }),
    readStatus: () => read(),
    authorizeTransition: transitionAllowed, authorizeClassification: transitionAllowed,
    commitStatusChange: save, commitClassification: save,
    authorizeAssessment: (user, key) => user === actor && key === id ? grant : null,
    readAssessment: (key, token) => { if (token !== scope || key !== id) fail(403); return read(); },
    commitAssessment: (key, revision, change, user, token) => {
      if (key !== id || user !== uid || token !== scope) fail(403);
      return commit(revision, null, change);
    },
    authorizeAssociation: (user, target) => user === actor && target.outageId === id ? grant : null,
    associations: new Map([['zones', adapter], ['assets', adapter]]),
  };
}
