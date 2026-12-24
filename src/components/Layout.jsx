import { Suspense } from 'react';
import { NavLink, Outlet, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth';
import { useChats } from '../lib/chats';
import { APP_NAME } from '../config';
import Avatar from './Avatar';
import PushPrompt from './PushPrompt';
import { CalendarIcon, CameraIcon, ChatIcon, CreateIcon, GamesIcon, HeartIcon, HomeIcon, ReelsIcon, SearchIcon, ShieldIcon } from './Icons';
import { useSnaps } from '../lib/snaps';
import { useNotifications } from '../lib/notifications';
import { useRoom } from '../lib/rooms';

// Shows the current room; tap to switch, create or join rooms.
function RoomButton({ className }) {
  const { room, rooms } = useRoom();
  // Only in the Main room (like before rooms existed): the top bar keeps showing the app name.
  const single = rooms?.length === 1 && room?.is_main && className === 'brand';
  return (
    <NavLink to="/rooms" className={`room-switch ${className}`} aria-label={`Room: ${room?.name}. Change room`}>
      <span className="room-switch-name">{single ? APP_NAME : room?.name}</span>
      <span className="room-switch-caret" aria-hidden>▾</span>
    </NavLink>
  );
}

const Badge = ({ n }) => (n > 0 ? <span className="count">{n > 99 ? '99+' : n}</span> : null);

// Mobile: top bar + bottom tab bar. Desktop: left sidebar.
// Inside a chat room on mobile, both bars hide so the chat gets the whole screen.
export default function Layout() {
  const { profile } = useAuth();
  const { totalUnread } = useChats();
  const { unread: notifUnread } = useNotifications();
  const { unopened: snapsNew } = useSnaps();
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
    // On phones Snaps and the heart sit in the top bar instead.
    {
      to: '/snaps',
      label: 'Snaps',
      icon: <span className="icon-badge"><CameraIcon /><Badge n={snapsNew} /></span>,
      desktopOnly: true,
    },
    { to: '/games', label: 'Games', icon: <GamesIcon />, desktopOnly: true },
    { to: '/events', label: 'Events', icon: <CalendarIcon />, desktopOnly: true },
    {
      to: '/notifications',
      label: 'Notifications',
      icon: <span className="icon-badge"><HeartIcon /><Badge n={notifUnread} /></span>,
      desktopOnly: true,
    },
    // On phones the Admin page is reached from your profile, to keep the tab bar short.
    ...(profile?.is_admin ? [{ to: '/admin', label: 'Admin', icon: <ShieldIcon />, desktopOnly: true }] : []),
    { to: `/u/${profile.username}`, label: 'Profile', icon: <Avatar profile={profile} size={26} /> },
  ];

  return (
    <div className={`shell${inRoom ? ' in-room' : ''}${inReels ? ' in-reels' : ''}`}>
      <header className="topbar">
        <RoomButton className="brand" />
        <NavLink to="/snaps" className="icon-btn topbar-heart topbar-snaps" aria-label={`Snaps${snapsNew ? ` (${snapsNew} new)` : ''}`}>
          <span className="icon-badge"><CameraIcon /><Badge n={snapsNew} /></span>
        </NavLink>
        <NavLink to="/games" className="icon-btn topbar-heart topbar-games" aria-label="Games">
          <GamesIcon />
        </NavLink>
        <NavLink to="/notifications" className="icon-btn topbar-heart" aria-label={`Notifications${notifUnread ? ` (${notifUnread} new)` : ''}`}>
          <span className="icon-badge"><HeartIcon /><Badge n={notifUnread} /></span>
        </NavLink>
      </header>
      <nav className="nav" aria-label="Main">
        <span className="brand nav-brand">{APP_NAME}</span>
        <RoomButton className="nav-room" />
        {tabs.map((t) => (
          <NavLink key={t.to} to={t.to} end={t.end} className={`nav-item${t.desktopOnly ? ' desktop-only' : ''}`}>
            {t.icon}
            <span className="nav-label">{t.label}</span>
          </NavLink>
        ))}
      </nav>
      <main className="content">
        <Suspense fallback={<div className="spinner" aria-label="Loading" />}>
          <Outlet />
        </Suspense>
      </main>
      <PushPrompt />
    </div>
  );
}
