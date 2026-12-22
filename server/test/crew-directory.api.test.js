import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import test from 'node:test';
import { accessCookie } from '../src/utils/auth-cookie.js';
import db from '../src/config/data-source.js';
import env from '../src/config/env.js';
import { signToken } from '../src/utils/jwt.js';
import { seedPermissions } from '../src/database/seeds/permissions.seed.js';
import { isolatedPostgres } from './helpers/isolated-postgres.js';

const origin = 'https://crew-directory.example.test';
Object.assign(env, {
  FRONTEND_URL: origin, JWT_SECRET: randomBytes(32).toString('hex'),
  JWT_ISSUER: 'test-api', JWT_AUDIENCE: 'test-client',
});
const { default: app } = await import('../src/app.js');

test('crew directory requires grants and returns filtered, safe current roster data', { timeout: 180000 }, async t => {
  await isolatedPostgres(async options => {
    db.setOptions({ ...options, username: options.user, extra: options });
    await db.initialize();
    let server;
    try {
      const [connection] = await db.query('SELECT current_database() AS db, inet_server_port() AS port');
      assert.deepEqual(connection,{db:'gridwatch_migration_test',port:options.port});
      await db.runMigrations();
      await seedPermissions(db.manager);
      const getRole = async role_name => await db.manager.findOneBy('Role', { role_name }) ??
        db.manager.save('Role', { role_name });
      const dispatcherRole = await getRole('Dispatcher');
      const unprivilegedRole = await getRole('Consumer-Service Agent');
      const technicianRole = await getRole('Field Technician');
      const account = (role_id, name) => db.manager.save('User', {
        role_id, full_name: name, email: randomUUID() + '@example.test', password_hash: 'unusable',
      });
      const dispatcher = await account(dispatcherRole.role_id, 'Dispatcher');
      const unprivileged = await account(unprivilegedRole.role_id, 'Unprivileged');
      const leader = await account(technicianRole.role_id, 'Crew Leader');
      const technician = await account(technicianRole.role_id, 'Field Technician');
      const former = await account(technicianRole.role_id, 'Former Member');
      const archived = await account(technicianRole.role_id, 'Archived Member');
      for (const [user, employee_code, employment_status] of [
        [leader, 'TECH-01', 'active'], [technician, 'TECH-02', 'inactive'],
        [former, 'TECH-03', 'active'], [archived, 'TECH-04', 'active'],
      ]) {
        await db.manager.save('TechnicianProfile', {
          technician_id: user.user_id, employee_code, employment_status, notes: 'private fixture note',
        });
      }
      await db.manager.update('User', { user_id: archived.user_id }, { archived_at: new Date() });

      const area = await db.manager.save('ServiceArea', { area_code: 'NORTH', area_name: 'Northern Area' });
      const activeCrew = await db.manager.save('Crew', {
        crew_code: 'CREW-01', crew_name: 'North Response', home_service_area_id: area.service_area_id,
      });
      await db.manager.save('Crew', { crew_code: 'CREW-02', crew_name: 'Reserve Crew', is_active: false });
      const today = new Date().toISOString().slice(0, 10);
      await db.manager.save('CrewMembership', {
        crew_id: activeCrew.crew_id, technician_id: leader.user_id,
        is_crew_leader: true, valid_from: today, valid_to: null,
      });
      await db.manager.save('CrewMembership', {
        crew_id: activeCrew.crew_id, technician_id: technician.user_id,
        is_crew_leader: false, valid_from: today, valid_to: null,
      });
      await db.manager.save('CrewMembership', {
        crew_id: activeCrew.crew_id, technician_id: former.user_id,
        is_crew_leader: true, valid_from: '2000-01-01', valid_to: '2000-12-31',
      });
      await db.manager.save('CrewMembership', {
        crew_id: activeCrew.crew_id, technician_id: archived.user_id,
        is_crew_leader: false, valid_from: today, valid_to: null,
      });

      const token = async id => await signToken(id);
      const dispatcherCookie = accessCookie + '=' + await token(dispatcher.user_id);
      const unprivilegedCookie = accessCookie + '=' + await token(unprivileged.user_id);
      server = app.listen(0, '127.0.0.1');
      await once(server, 'listening');
      const url = 'http://127.0.0.1:' + server.address().port + '/api/crews';
      const get = (path = '', cookie = dispatcherCookie) => fetch(url + path, {
        headers: cookie ? { Cookie: cookie, Origin: origin } : { Origin: origin },
      });

      await t.test('authentication and crews.read are required', async () => {
        assert.equal((await get('', null)).status, 401);
        assert.equal((await get('', unprivilegedCookie)).status, 403);
      });

      await t.test('directory supports literal search, status, area and pagination', async () => {
        const response = await get('?page=1&limit=1&status=active&home_service_area_id=' + area.service_area_id);
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.deepEqual(result.meta, { page: 1, limit: 1, total: 1, totalPages: 1 });
        assert.deepEqual(result.data.map(row => row.crew_code), ['CREW-01']);
        assert.equal(result.data[0].memberCount, 2);
        assert.deepEqual(result.data[0].members.map(member => member.full_name), ['Crew Leader']);
        assert.deepEqual(result.summary, {
          totalCrews: 2, totalTechnicians: 3, activeCrews: 1, inactiveCrews: 1,
        });
        assert.equal((await (await get('?search=%25')).json()).meta.total, 0);
        assert.equal((await (await get('?status=inactive')).json()).data[0].crew_code, 'CREW-02');
        for (const query of ['?limit=101', '?page=0', '?status=unknown',
          '?home_service_area_id=9223372036854775808', '?status=active&status=inactive', '?extra=1']) {
          assert.equal((await get(query)).status, 400, query);
        }
      });

      await t.test('details include only current roster fields and hide private account data', async () => {
        const response = await get('/' + activeCrew.crew_id);
        assert.equal(response.status, 200);
        const result = await response.json();
        assert.equal(result.data.memberCount, 2);
        assert.deepEqual(result.data.members.map(member => member.full_name), ['Crew Leader', 'Field Technician']);
        assert.deepEqual(result.data.members.map(member => member.employment_status), ['active', 'inactive']);
        assert.equal(JSON.stringify(result).includes('private fixture note'), false);
        assert.equal(JSON.stringify(result).includes('@example.test'), false);
        assert.equal(JSON.stringify(result).includes('password_hash'), false);
        assert.equal((await get('/01')).status, 400);
        assert.equal((await get('/9223372036854775807')).status, 404);
      });
      const {checkAdministration} = await import('./helpers/crew-admin.js');
      await checkAdministration(t,url,{account,getRole,area,dispatcher,activeCrew,technician,archived});
    } finally {
      if (server) await new Promise(resolve => server.close(resolve));
      await db.destroy();
    }
  });
});
