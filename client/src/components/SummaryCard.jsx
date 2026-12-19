export default function SummaryCard({ title, value }) {
  return (
    <article className="summary-card">
      <h3 className="summary-card__title">{title}</h3>
      <p className="summary-card__value">{value ?? 'Data unavailable'}</p>
    </article>
  );
}
