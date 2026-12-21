import { assetId, filters, validateAsset } from '../validators/asset.validator.js';
import { listAssets, getAsset, writeAsset } from '../services/asset.service.js';

export async function list(req, res) {
  const options = filters(req.query);
  if (options.status === 'archived' && !req.user.permissions.includes('assets.archive')) {
    return res.status(403).json({ success: false, message: 'Permission denied.', data: null });
  }
  res.json({ success: true, message: 'Assets retrieved.', ...await listAssets(options) });
}

export async function detail(req, res) {
  const data = await getAsset(assetId(req.params.id), req.user.permissions.includes('assets.archive'));
  res.json({ success: true, message: 'Asset retrieved.', data });
}

export const mutate = operation => async (req, res) => {
  const id = operation === 'create' ? null : assetId(req.params.id);
  const data = await writeAsset(req.user, operation, id, validateAsset(req.body, operation));
  const message = { create: 'Asset registered.', update: 'Asset updated.', archive: 'Asset archived.' };
  res.status(operation === 'create' ? 201 : 200).json({ success: true, message: message[operation], data });
};
