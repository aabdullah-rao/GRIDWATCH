import Icon from './Icon.jsx';
import '../styles/semantic-badge.css';

export default function SemanticBadge({ tone, icon, children }) {
  return (
    <span className="semantic-badge theme-surface" data-tone={tone}>
      {icon && <Icon name={icon} />}{children}
    </span>
  );
}
