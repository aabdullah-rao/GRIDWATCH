import { getCrew, listCrews } from '../services/crew-directory.service.js';
import { validateCrewId, validateCrewQuery } from '../validators/crew.validator.js';

export async function list(req, res) {
  const result = await listCrews(validateCrewQuery(req.query));
  res.json({ success: true, message: 'Crews retrieved.', ...result });
}

export async function details(req, res) {
  const data = await getCrew(validateCrewId(req.params.id));
  res.json({ success: true, message: 'Crew retrieved.', data });
}
