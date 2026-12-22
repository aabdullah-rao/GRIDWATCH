import { useEffect, useState } from 'react';
import { Link } from 'react-router';
import { useAuth } from '../auth/AuthContext.js';
import api from '../services/api.js';
import ThemeArtwork from '../components/ThemeArtwork.jsx';
import Icon from '../components/Icon.jsx';
import SummaryCard from '../components/SummaryCard.jsx';
import '../styles/dashboard.css';

const summaryCards = [
  { title: 'Active Outages', variant: 'outages', icon: 'Outages', value: null },
  { title: 'Field Crews', variant: 'crews', icon: 'Field Crews', value: null },
  { title: 'Registered Assets', variant: 'assets', icon: 'Assets', value: null },
  { title: 'Maintenance Work Orders', variant: 'maintenance', icon: 'wrench', value: null },
];

function WelcomeHero() {
  return (
    <section className="hero">
      <ThemeArtwork className="hero__art" />
      <p className="eyebrow">Operational Summary</p>
      <h2>Welcome to <strong>Grid<span>Watch</span></strong></h2>
      <p className="hero__description">Track outages, field crew activity and maintenance work in one place.</p>
      <a className="primary-action" href="#grid-map">View Map <Icon name="arrow" /></a>
    </section>
  );
}

function EmptyPanel({ id, title, icon, illustration, children }) {
  return (
    <section className="panel" id={id} aria-labelledby={`${id}-title`} tabIndex={-1}>
      <h2 id={`${id}-title`}><Icon name={icon} />{title}</h2>
      <div className="panel__empty">
        <Icon name={illustration} />
        <p>{children}</p>
      </div>
    </section>
  );
}

function OrderCount({ card }) {
  const [value, setValue] = useState(null);
  useEffect(() => {
    const controller = new AbortController();
    api.get('/work-orders', { params: { limit: 1 }, signal: controller.signal })
      .then(({ data }) => setValue(data.meta.total)).catch(() => setValue(null));
    return () => controller.abort();
  }, []);
  return <Link to="/work-orders" className="order-count">
    <SummaryCard {...card} value={value} />
  </Link>;
}

export default function Dashboard() {
  const { user } = useAuth();
  return (
    <div className="dashboard">
      <WelcomeHero />
      <section className="dashboard__cards" aria-label="Operational summary">
        {summaryCards.map(card => card.variant === 'maintenance' && user.permissions.includes('work_orders.read')
          ? <OrderCount key={user.user_id} card={card} /> : <SummaryCard key={card.variant} {...card} />)}
      </section>
      <div className="dashboard__panels">
        <EmptyPanel id="grid-map" title="Grid Map" icon="Service Areas" illustration="map">
          Grid map data is unavailable.
        </EmptyPanel>
        <EmptyPanel id="activity" title="Recent Activity" icon="history" illustration="clock">
          Activity will appear here once data is connected.
        </EmptyPanel>
      </div>
    </div>
  );
}
