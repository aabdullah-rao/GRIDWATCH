import { useEffect, useRef, useState } from 'react';
import { Outlet, useMatch } from 'react-router';
import Header from '../components/Header.jsx';
import Sidebar from '../components/Sidebar.jsx';

function restoreHiddenFocus(element, toggle) {
  if (!element || element.getClientRects().length) return;

  if (element === toggle || element.matches('.sidebar__close')) {
    document.querySelector('#sidebar [aria-current="page"]')?.focus();
  } else if (element.closest('#sidebar')) {
    toggle?.focus();
  }
}

export default function AppLayout() {
  const [isMobileOpen, setMobileOpen] = useState(false);
  const administration = useMatch('/administration');
  const crews = useMatch('/field-crews');
  const assets = useMatch('/assets');
  const shifts = useMatch('/shift-handover');
  const reports = useMatch('/reports');
  const notifications = useMatch('/notifications');
  const maintenance = useMatch('/maintenance-plans');
  const inspections = useMatch('/inspections');
  const orders = useMatch('/work-orders');
  const outages = useMatch('/outages');
  const serviceAreas = useMatch('/service-areas');
  const menuButton = useRef(null);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 48rem)');
    function resetMenu() {
      restoreHiddenFocus(document.activeElement, menuButton.current);
      setMobileOpen(false);
    }
    desktop.addEventListener('change', resetMenu);
    return () => desktop.removeEventListener('change', resetMenu);
  }, []);

  function closeMenu() {
    setMobileOpen(false);
    menuButton.current?.focus();
  }

  return (
    <div
      className="app-layout"
      onBlur={(event) => {
        // Some browsers blur hidden controls before the media query changes.
        if (!event.relatedTarget) restoreHiddenFocus(event.target, menuButton.current);
      }}
      onKeyDown={(event) => {
        if (isMobileOpen && event.key === 'Escape') closeMenu();
      }}
    >
      <a className="skip-link" href="#main">Skip to content</a>
      <Header
        title={shifts ? 'Shift Handover' : reports ? 'Reports' : notifications ? 'Notifications' : maintenance ? 'Maintenance' : inspections ? 'Inspections' : orders ? 'Work Orders' : administration ? 'Administration' : crews ? 'Field Crews' : assets ? 'Assets Management' : outages ? 'Outages' : serviceAreas ? 'Service Areas' : 'Dashboard'}
        menuButtonRef={menuButton}
        isMobileOpen={isMobileOpen}
        onMenuToggle={() => setMobileOpen((open) => !open)}
      />
      <Sidebar isMobileOpen={isMobileOpen} onClose={closeMenu} />
      <main className="app-layout__main" id="main" tabIndex={-1}>
        <Outlet />
      </main>
    </div>
  );
}
