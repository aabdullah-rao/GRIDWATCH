import { validateLookup } from '../validators/infrastructure-lookup.validator.js';
import { listLookup } from '../services/infrastructure-lookup.service.js';

export function lookup(spec) {
  return async (req, res) => {
    const options = validateLookup(req.query, Object.keys(spec.filters));
    const result = await listLookup(spec, options);
    res.json({ success: true, message: 'Lookup results retrieved.', ...result });
  };
}
