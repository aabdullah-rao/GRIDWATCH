import Icon from './Icon.jsx';

export default function SummaryCard({ title, value, variant, icon }) {
  return (
    <article className={`summary-card summary-card--${variant}`}>
      <Icon name={icon} />
      <h3>{title}</h3>
      <p className={value == null ? 'summary-card__empty' : undefined}>
        {value ?? 'Data unavailable'}
      </p>
    </article>
  );
}
