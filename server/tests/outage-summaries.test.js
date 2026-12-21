import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadResources, createReadCrews } from '../src/modules/outages/persistence/outage-summaries.js';

const scope = Symbol('trusted');
const id = '9223372036854775807';
const area = { service_area_id: '11', area_name: 'North' };
const zone = { zone_id: '12', zone_code: 'Z1', zone_name: 'Hill' };
const asset = { asset_id: '9007199254740993', asset_tag: 'A1', asset_name: 'Transformer' };
const crew = { crew_assignment_id: '31', crew_id: '41', crew_code: 'C1',
  crew_name: 'Alpha', assignment_status: 'Rejected' };

function setup(grant, rows = {}, allowed = [id]) {
  const calls = [];
  const manager = {
    getRepository(entity) {
      const name = entity.options.name;
      const call = { name, conditions: [], joins: [] };
      calls.push(call);
      const query = {
        select(fields) { call.fields = fields; return query; },
        innerJoin(path) { call.joins.push(path); return query; },
        where(sql, params) { call.conditions.push([sql, params]); return query; },
        andWhere(sql, params) { call.conditions.push([sql, params]); return query; },
        getOne() { return { outage_id: id }; },
        getRawMany() {
          if (rows[name] instanceof Error) throw rows[name];
          return rows[name] ?? [];
        },
      };
      return { createQueryBuilder: () => query };
    },
  };
  const db = { transaction(level, work) {
    assert.equal(level, 'REPEATABLE READ');
    return work(manager);
  } };
  const resolve = (tx, token) => token === scope ? allowed : null;
  function authorize(tx, token, outageId, section) {
    assert.equal(tx, manager);
    assert.equal(token, scope);
    assert.equal(outageId, id);
    assert.equal(calls.length, 1);
    return { complete: true, outageId, section, ...grant };
  }
  return {
    calls, resources: createReadResources(resolve, authorize, db),
    crews: createReadCrews(resolve, authorize, db),
  };
}

const resources = { zoneIds: ['12'], assetIds: [asset.asset_id], areaIds: ['11'] };
const crews = { assignmentIds: ['31'], crewIds: ['41'] };

test('zone and asset links share one area, preserve BIGINTs and exclude private fields', async () => {
  const second = { ...zone, zone_id: '13', zone_code: 'Z2' };
  const link = { outage_id: id, ...area, ...zone, impact_notes: 'private' };
  const f = setup({ ...resources, zoneIds: ['12', '13'] }, {
    OutageAffectedZone: [link, link, { ...link, ...second }],
    OutageAffectedAsset: [{ outage_id: id, ...area, ...asset, notes: 'private' }],
  });
  assert.deepEqual(await f.resources(id, scope), {
    affected_service_areas: [area], affected_zones: [zone, second], affected_assets: [asset],
  });
  assert.equal(f.calls.length, 3);
  const [outage, zones, assets] = f.calls;
  assert.deepEqual(outage.fields, ['outage.outage_id']);
  assert.deepEqual(zones.joins, ['link.zone', 'zone.service_area']);
  assert.deepEqual(assets.joins, ['link.asset', 'asset.zone', 'zone.service_area']);
  for (const call of [zones, assets]) {
    assert.deepEqual(call.conditions[0], ['link.outage_id = :id', { id }]);
    assert.deepEqual(call.conditions[2], ['area.service_area_id = ANY(:areaIds)', { areaIds: ['11'] }]);
    assert.doesNotMatch(call.fields.join(), /notes|created_by/);
  }
  assert.deepEqual(zones.conditions[1][1], { zoneIds: ['12', '13'] });
  assert.deepEqual(assets.conditions[1][1], { assetIds: [asset.asset_id] });
});

test('asset alone derives its area without adding its zone to affected zones', async () => {
  const f = setup({ ...resources, zoneIds: [] }, {
    OutageAffectedAsset: [{ outage_id: id, ...area, ...asset }],
  });
  assert.deepEqual(await f.resources(id, scope), {
    affected_service_areas: [area], affected_zones: [], affected_assets: [asset],
  });
});

test('multiple assignments preserve statuses and exclude actors and reasons', async () => {
  const other = { crew_assignment_id: '32', crew_id: '42', crew_code: 'C2',
    crew_name: 'Beta', assignment_status: 'Pending' };
  const grant = { assignmentIds: ['31', '32'], crewIds: ['41', '42'] };
  const f = setup(grant, { CrewAssignment: [crew, crew, other].map(row => ({
    ...row, outage_id: id, rejection_reason: 'private', acting_user_id: '7', assigned_by: '8',
  })) });
  assert.deepEqual(await f.crews(id, scope), [crew, other]);
  assert.equal(f.calls.length, 2);
  assert.deepEqual(f.calls[1].conditions, [
    ['assignment.outage_id = :id', { id }],
    ['assignment.crew_assignment_id = ANY(:assignmentIds)', { assignmentIds: grant.assignmentIds }],
    ['crew.crew_id = ANY(:crewIds)', { crewIds: grant.crewIds }],
  ]);
  assert.doesNotMatch(f.calls[1].fields.join(), /reason|user_id|assigned_by/);
});

test('explicit complete empty grants and empty reads permit empty arrays', async () => {
  const f = setup({ areaIds: [], zoneIds: [], assetIds: [] });
  assert.deepEqual(await f.resources(id, scope), {
    affected_service_areas: [], affected_zones: [], affected_assets: [],
  });
  assert.deepEqual(await setup({ assignmentIds: [], crewIds: [] }).crews(id, scope), []);
});

test('invalid identifiers, invalid tokens and invisible outages prevent related queries', async () => {
  const f = setup(resources, {}, []);
  await assert.rejects(f.resources('01', scope), { status: 400 });
  for (const token of [undefined, {}, Symbol('trusted')]) {
    await assert.rejects(f.crews(id, token), { status: 403 });
  }
  assert.equal(await f.resources(id, scope), null);
  assert.equal(f.calls.length, 0);
});

test('outage visibility cannot replace complete section authorization', async () => {
  for (const invalid of [{ complete: false }, { section: 'crews' }, { outageId: '3' },
    { zoneIds: null }, { assetIds: ['1 OR TRUE'] }]) {
    const f = setup({ ...resources, ...invalid });
    await assert.rejects(f.resources(id, scope), { status: 403 });
    assert.equal(f.calls.length, 1);
  }
  await assert.rejects(setup({ ...crews, complete: false }).crews(id, scope), { status: 403 });
});

test('rejects cross-outage, mismatched resource and incomplete assignment results', async () => {
  for (const row of [{ outage_id: '1' }, { zone_id: '15' }, { service_area_id: '19' }]) {
    const f = setup({ ...resources, assetIds: [] }, {
      OutageAffectedZone: [{ outage_id: id, ...area, ...zone, ...row }],
    });
    await assert.rejects(f.resources(id, scope), { status: 403 });
  }
  await assert.rejects(setup(crews).crews(id, scope), { status: 403 });
  await assert.rejects(setup({ ...crews, assignmentIds: [] }).crews(id, scope), { status: 403 });
  const f = setup(crews, { CrewAssignment: [{ ...crew, outage_id: '1' }] });
  await assert.rejects(f.crews(id, scope), { status: 403 });
});

test('database errors propagate instead of returning partial summaries', async () => {
  const failure = new Error('query failed');
  const f = setup(resources, { OutageAffectedAsset: failure });
  await assert.rejects(f.resources(id, scope), failure);
});
