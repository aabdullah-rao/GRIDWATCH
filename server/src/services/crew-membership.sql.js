// Match the shared active membership checks, including ambiguous overlapping periods.
export const crewMembership = technician => `c.is_active AND 1=(SELECT count(*) FROM crew_memberships period
  JOIN technician_profiles p USING(technician_id)
  WHERE period.crew_id=c.crew_id AND period.technician_id=${technician} AND p.employment_status='active'
  AND (statement_timestamp() AT TIME ZONE 'Asia/Karachi')::date
      BETWEEN period.valid_from AND coalesce(period.valid_to,'infinity'::date))`;
