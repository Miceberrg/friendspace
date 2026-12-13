import { NavLink, Outlet } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { APP_NAME } from '../config';
import Avatar from './Avatar';
import { HomeIcon, SearchIcon, ShieldIcon } from './Icons';

// Mobile: top bar + bottom tab bar. Desktop: left sidebar.
export default function Layout() {
  const { profile } = useAuth();
  const tabs = [
    { to: '/', label: 'Home', icon: <HomeIcon />, end: true },
    { to: '/search', label: 'Search', icon: <SearchIcon /> },
    ...(profile?.is_admin ? [{ to: '/admin', label: 'Admin', icon: <ShieldIcon /> }] : []),
    { to: `/u/${profile.username}`, label: 'Profile', icon: <Avatar profile={profile} size={26} /> },
  ];

  return (
    <div className="shell">
      <header className="topbar">
        <span className="brand">{APP_NAME}</span>
      </header>
      <nav className="nav" aria-label="Main">
        <span className="brand nav-brand">{APP_NAME}</span>
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className="nav-item">
            {t.icon}
            <span className="nav-label">{t.label}</span>
          </NavLink>
        ))}
      </nav>
      <main className="content">
        <Outlet />
      </main>
    </div>
  );
}
