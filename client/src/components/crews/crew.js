// Internal presentation only. IDs stay decimal strings. A supplied roster contains
// authorized memberships for the selected period, never an inferred eligibility list.
export function leaders(crew) {
  return crew.members?.filter(member => member.is_crew_leader === true) ?? [];
}

export function homeArea(crew) {
  return crew.home_service_area_id === null ? 'Not assigned' : crew.area_name ?? 'Unavailable';
}

const calendar = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' });
const timestamp = new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeStyle: 'short' });

export function membershipDate(value) {
  if (!value) return 'Unavailable';
  const date = new Date(value + 'T00:00:00Z');
  return Number.isFinite(date.getTime()) ? calendar.format(date) : 'Unavailable';
}

export function createdAt(value) {
  const date = new Date(value);
  return value && Number.isFinite(date.getTime()) ? timestamp.format(date) : 'Unavailable';
}
