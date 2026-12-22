import { useLocation } from 'react-router';

export function useNotificationTarget() {
  const id = useLocation().state?.notificationTarget;
  return typeof id === 'string' && /^[1-9]\d{0,18}$/.test(id) ? id : null;
}
