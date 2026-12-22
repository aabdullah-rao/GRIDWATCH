import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import Icon from './Icon.jsx';
import api from '../services/api.js';
import '../styles/notifications.css';

export default function NotificationIndicator() {
  const [count,setCount] = useState(null);
  useEffect(() => {
    let request;
    async function refresh() {
      request?.abort();
      request = new AbortController();
      const {signal} = request;
      try {
        const {data} = await api.get('/notifications/unread-count',{signal});
        if (!signal.aborted) setCount(data.data.unread_count);
      } catch {
        if (!signal.aborted) setCount(null);
      }
    }
    refresh();
    const timer = setInterval(refresh,60000);
    window.addEventListener('focus',refresh);
    window.addEventListener('inbox-change',refresh);
    return () => {
      request?.abort();
      clearInterval(timer);
      window.removeEventListener('focus',refresh);
      window.removeEventListener('inbox-change',refresh);
    };
  },[]);
  return <Link className="inbox-link" to="/notifications"
    aria-label={'Notifications, ' + (count === null ? 'count unavailable' : count + ' unread')}>
    <Icon name="Notifications" />
    {count > 0 && <strong>{count > 99 ? '99+' : count}</strong>}
  </Link>;
}
