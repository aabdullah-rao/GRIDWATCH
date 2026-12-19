export default function Header({
  title = 'Dashboard',
  isMobileOpen = false,
  onMenuToggle,
  menuButtonRef,
}) {
  return (
    <header className="header">
      <button
        ref={menuButtonRef}
        type="button"
        className="header__menu-toggle"
        aria-controls="sidebar"
        aria-expanded={isMobileOpen}
        onClick={onMenuToggle}
      >
        {isMobileOpen ? 'Close navigation' : 'Open navigation'}
      </button>
      <h1 className="header__title">{title}</h1>
    </header>
  );
}
