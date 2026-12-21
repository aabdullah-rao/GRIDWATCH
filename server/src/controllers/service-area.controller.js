import * as service from '../services/service-area.service.js';
import { validateBody, validateId, validateQuery } from '../validators/service-area.validator.js';

export async function listAreas(req, res) {
  const result = await service.listAreas(validateQuery(req.query));
  res.json({ success: true, message: 'Service areas retrieved.', ...result });
}

export async function getArea(req, res) {
  const data = await service.getArea(validateId(req.params.id));
  res.json({ success: true, message: 'Service area retrieved.', data });
}

export async function createArea(req, res) {
  const data = await service.createArea(validateBody(req.body));
  res.status(201).json({ success: true, message: 'Service area created.', data });
}

export async function updateArea(req, res) {
  const data = await service.updateArea(validateId(req.params.id), validateBody(req.body, true));
  res.json({ success: true, message: 'Service area updated.', data });
}
