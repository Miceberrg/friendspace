import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useChats } from '../lib/chats';
import { APP_NAME } from '../config';
import Avatar from './Avatar';
import { ChatIcon, CreateIcon, HomeIcon, ReelsIcon, SearchIcon, ShieldIcon } from './Icons';

// Mobile: top bar + bottom tab bar. Desktop: left sidebar.
// Inside a chat room on mobile, both bars hide so the chat gets the whole screen.
export default function Layout() {
  const { profile } = useAuth();
  const { totalUnread } = useChats();
  const { pathname } = useLocation();
  const inRoom = /^\/chats\/(?!new$|new-group$)[^/]+$/.test(pathname);
  const inReels = /^\/reels(\/|$)/.test(pathname);

  const tabs = [
    { to: '/', label: 'Home', icon: <HomeIcon />, end: true },
    { to: '/search', label: 'Search', icon: <SearchIcon /> },
    { to: '/new', label: 'Create', icon: <CreateIcon /> },
    { to: '/reels', label: 'Reels', icon: <ReelsIcon /> },
    {
      to: '/chats',
      label: 'Chats',
      icon: (
        <span className="icon-badge">
          <ChatIcon />
          {totalUnread > 0 && <span className="count">{totalUnread > 99 ? '99+' : totalUnread}</span>}
        </span>
      ),
    },
    // On phones the Admin page is reached from your profile, to keep the tab bar short.
    ...(profile?.is_admin ? [{ to: '/admin', label: 'Admin', icon: <ShieldIcon />, desktopOnly: true }] : []),
    { to: `/u/${profile.username}`, label: 'Profile', icon: <Avatar profile={profile} size={26} /> },
  ];

  return (
    <div className={`shell${inRoom ? ' in-room' : ''}${inReels ? ' in-reels' : ''}`}>
      <header className="topbar">
        <span className="brand">{APP_NAME}</span>
      </header>
      <nav className="nav" aria-label="Main">
        <span className="brand nav-brand">{APP_NAME}</span>
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={`nav-item${t.desktopOnly ? ' desktop-only' : ''}`}>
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
