import SemanticBadge from '../SemanticBadge.jsx';

export function CrewStatus({ active }) {
  if (typeof active !== 'boolean') return 'Unavailable';
  return <SemanticBadge tone={active ? 'green' : 'gray'}>{active ? 'Active' : 'Inactive'}</SemanticBadge>;
}

export function EmploymentStatus({ status }) {
  if (status === 'suspended') return <SemanticBadge tone="red">Suspended</SemanticBadge>;
  if (status === 'active') return <SemanticBadge tone="green">Active</SemanticBadge>;
  if (status === 'inactive') return <SemanticBadge tone="gray">Inactive</SemanticBadge>;
  return 'Unavailable';
}
