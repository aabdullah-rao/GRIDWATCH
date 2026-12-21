import SemanticBadge from '../SemanticBadge.jsx';
import { statuses } from './asset.js';

export default function AssetStatus({ value }) {
  const status = statuses[value];
  return status?.tone
    ? <SemanticBadge tone={status.tone}>{status.label}</SemanticBadge>
    : 'Unavailable';
}
