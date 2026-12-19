import SummaryCard from '../components/SummaryCard.jsx';

const summaryCards = [
  { title: 'Active Outages', value: null },
  { title: 'Field Crews', value: null },
  { title: 'Registered Assets', value: null },
  { title: 'Maintenance Work Orders', value: null },
];

export default function Dashboard() {
  return (
    <>
      <WelcomePanel />
      <section className="dashboard__summary" aria-labelledby="summary-title">
        <h2 className="dashboard__heading" id="summary-title">Operational Summary</h2>
        <div className="dashboard__cards">
          {summaryCards.map(({ title, value }) => (
            <SummaryCard key={title} title={title} value={value} />
          ))}
        </div>
      </section>
      <section className="dashboard__activity" aria-labelledby="activity-title">
        <h2 className="dashboard__heading" id="activity-title">Recent Activity</h2>
        <p>Activity updates will appear here when live data is connected.</p>
      </section>
    </>
  );
}

function WelcomePanel() {
  return (
    <section className="dashboard">
      <div className="dashboard__intro">
        <p className="dashboard__eyebrow">Utility operations</p>
        <h2>Welcome to GridWatch</h2>
        <p>
          This dashboard will bring outage updates, field crew activity and
          maintenance work together. Live data is not connected yet.
        </p>
      </div>
      <svg className="dashboard__grid" viewBox="0 0 420 220" aria-hidden="true">
        <circle cx="280" cy="104" r="83" fill="#c7e9e6" />
        <path fill="#a5d9d6" d="M0 220Q100 132 200 165T420 99V220Z" />
        <path fill="#65b5ba" d="M60 220Q210 119 420 180V220Z" />
        <path fill="#298298" d="M130 220Q300 205 420 144V220Z" />
        <g fill="none" stroke="#174660" strokeLinejoin="round">
          <path d="M0 66Q72 140 145 105Q210 105 270 54Q360 114 440 56
                   M0 88Q72 155 145 120Q210 125 270 81Q360 140 440 82" />
          <defs><g id="tower" strokeWidth="3">
            <path d="M-33 163L0 0 33 163M-23 114L15 75H-15L23 114H-23L33 163M23 114L-33 163
                     M-10 47L10 47L-15 75M-10 47L15 75
                     M0 14L-36 27H36ZM-8 41L-45 54H45L8 41Z" />
          </g></defs>
          <use href="#tower" transform="translate(270 27)" />
          <use href="#tower" transform="translate(145 90) scale(.56)" />
        </g>
      </svg>
    </section>
  );
}
