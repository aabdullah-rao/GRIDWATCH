import { randomUUID } from 'node:crypto';
import db from '../../../config/data-source.js';
import Outage from '../../../database/entities/outage.entity.js';
import OutageStatusHistory from '../../../database/entities/outage-status-history.entity.js';

const referenceConstraint = 'UQ_23289406bf949408c81525c9054';
const maxAttempts = 3;

// Supply the registration policy when wiring the protected controller.
export const createPersistOutage = (authorizeRegistration, dataSource = db, writeAudit) => async (data) => {
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      return await dataSource.transaction('READ COMMITTED', async manager => {
        const allowed = await authorizeRegistration(manager, data.reported_by, data);
        if (allowed !== true) {
          const error = new Error('Access denied.');
          error.status = 403;
          throw error;
        }

        // prepareOutageData supplies only validated registration columns.
        const outage = await manager.save(Outage, {
          ...data,
          outage_reference: randomUUID(),
          current_status: 'New',
        });
        if (typeof outage.outage_id !== 'string' || !/^[1-9]\d*$/.test(outage.outage_id)) {
          throw new Error('Invalid generated outage identifier.');
        }
        await manager.insert(OutageStatusHistory, {
          outage_id: outage.outage_id,
          from_status: null,
          to_status: 'New',
          changed_by: data.reported_by,
        });

        if (writeAudit !== undefined) {
          const recorded = await writeAudit(manager, Object.freeze({
            action: 'outages.create', actorId: data.reported_by,
            outageId: outage.outage_id, occurredAt: new Date().toISOString(),
          }));
          if (recorded !== true) throw new Error('Audit write was not confirmed.');
        }

        return {
          outage_id: outage.outage_id,
          outage_reference: outage.outage_reference,
          outage_type: outage.outage_type,
          priority: outage.priority,
          severity: outage.severity,
          current_status: outage.current_status,
        };
      });
    } catch (error) {
      // A failed PostgreSQL transaction cannot be reused.
      const cause = error.driverError ?? error;
      if (cause.code !== '23505' || cause.constraint !== referenceConstraint) throw error;
      if (attempt === maxAttempts) throw new Error('Unable to allocate an outage reference.');
    }
  }
};
