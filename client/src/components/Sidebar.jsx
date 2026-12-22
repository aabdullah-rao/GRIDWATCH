import ThemeArtwork from './ThemeArtwork.jsx';
import Brand from './Brand.jsx';
import Icon from './Icon.jsx';
import { NavLink } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import { hasPermission, routePermissions } from '../auth/session.js';

const navigationGroups = [
  {
    title: 'Overview',
    items: [{ label: 'Dashboard', to: '/dashboard' }],
  },
  {
    title: 'Operations',
    items: [
      { label: 'Outages', to: '/outages' },
      { label: 'Field Crews', to: '/field-crews' },
      { label: 'Shift Handover', to: '/shift-handover' },
      { label: 'Work Orders', to: '/work-orders' },
    ],
  },
  {
    title: 'Infrastructure',
    items: [
      { label: 'Assets', to: '/assets' },
      { label: 'Service Areas', to: '/service-areas' },
      { label: 'Maintenance', to: '/maintenance-plans' },
      { label: 'Inspections', to: '/inspections' },
    ],
  },
  {
    title: 'Monitoring',
    items: [{ label: 'Notifications', to: '/notifications' }, { label: 'Reports', to: '/reports' }],
  },
  {
    title: 'System',
    items: [{ label: 'Administration', to: '/administration' }],
  },
];

export default function Sidebar({ isMobileOpen = false, onClose }) {
  const { user } = useAuth();
  const visibleGroups = navigationGroups.map(group => ({ ...group, items: group.items.filter(({ to }) =>
    !routePermissions[to] || hasPermission(user, routePermissions[to])) })).filter(group => group.items.length);
  return (
    <aside
      id="sidebar"
      className={isMobileOpen ? 'sidebar sidebar--mobile-open' : 'sidebar'}
    >
      <div className="sidebar__header">
        <Brand />
        {isMobileOpen && onClose && (
          <button type="button" className="sidebar__close" onClick={onClose}>
            Close navigation
          </button>
        )}
      </div>

      <nav className="sidebar__nav" aria-label="Main navigation">
        {visibleGroups.map(({ title, items }) => (
          <section className="sidebar__group" key={title}>
            <h2 className="sidebar__heading">{title}</h2>
            <ul className="sidebar__list">
              {items.map(({ label, to }) => (
                <li className="sidebar__item" key={label}>
                  {to ? (
                    <NavLink
                      to={to}
                      className="sidebar__link"
                      onClick={isMobileOpen ? onClose : undefined}
                    >
                      <Icon name={label} />{label}
                    </NavLink>
                  ) : (
                    <span className="sidebar__unavailable" title="Unavailable">
                      <Icon name={label} />
                      {label} <span className="sidebar__status">(Unavailable)</span>
                    </span>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
      </nav>
      <ThemeArtwork className="sidebar__art" />
    </aside>
  );
}
