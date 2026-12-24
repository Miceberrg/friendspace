import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { ChatsProvider } from './lib/chats';
import { NotificationsProvider } from './lib/notifications';
import { CallProvider } from './lib/call';
import { RoomProvider, useRoom } from './lib/rooms';
import { SnapsProvider } from './lib/snaps';

import Layout from './components/Layout';
import Login from './pages/Login';

import Home from './pages/Home';
import Search from './pages/Search';
import Profile from './pages/Profile';

import Chats from './pages/Chats';

import ChatRoom from './pages/ChatRoom';

// Screens that aren't needed on first open download only when visited (faster start on phones).
const Signup = lazy(() => import('./pages/Signup'));
const EditProfile = lazy(() => import('./pages/EditProfile'));
const Admin = lazy(() => import('./pages/Admin'));
const NewChat = lazy(() => import('./pages/NewChat'));
const NewGroup = lazy(() => import('./pages/NewGroup'));
const GroupInfo = lazy(() => import('./pages/GroupInfo'));
const NewPost = lazy(() => import('./pages/NewPost'));
const PostPage = lazy(() => import('./pages/PostPage'));
const StoryViewer = lazy(() => import('./pages/StoryViewer'));
const Reels = lazy(() => import('./pages/Reels'));
const NewReel = lazy(() => import('./pages/NewReel'));
const Notifications = lazy(() => import('./pages/Notifications'));
const Call = lazy(() => import('./pages/Call'));
const Events = lazy(() => import('./pages/Events'));
const Rooms = lazy(() => import('./pages/Rooms'));
const FollowList = lazy(() => import('./pages/FollowList'));
const Snaps = lazy(() => import('./pages/Snaps'));
const SnapCamera = lazy(() => import('./pages/SnapCamera'));
const SnapViewer = lazy(() => import('./pages/SnapViewer'));
const RoomSettings = lazy(() => import('./pages/RoomSettings'));
const Games = lazy(() => import('./pages/Games'));
const GamePage = lazy(() => import('./pages/GamePage'));
const TournamentPage = lazy(() => import('./pages/TournamentPage'));
const GameRoom = lazy(() => import('./pages/GameRoom'));
const ComputerGame = lazy(() => import('./pages/ComputerGame'));
const Loading = () => <div className="splash"><div className="spinner" aria-label="Loading" /></div>;

export default function App() {
  const { session, profile, loading } = useAuth();

  if (session === undefined || (session && loading)) {
    return <div className="splash"><div className="spinner" aria-label="Loading" /></div>;
  }

  if (!session) {
    return (
      <Suspense fallback={<Loading />}>
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/join" element={<Signup />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
      </Suspense>
    );
  }

  return (
    <RoomProvider userId={profile.id}>
      <Member profile={profile} />
    </RoomProvider>
  );
}

// The logged-in app. Everything shows the current room; switching rooms reloads every screen
// (the call window lives above that, so a call keeps going).
function Member({ profile }) {
  const { rooms, room } = useRoom();
  if (rooms === null) return <Loading />;
  if (!room) {
    return (
      <Suspense fallback={<Loading />}>
        <Rooms standalone />
      </Suspense>
    );
  }

  return (
    <ChatsProvider userId={profile.id} room={room.id}>
     <NotificationsProvider userId={profile.id}>
     <SnapsProvider userId={profile.id} room={room.id}>
      <CallProvider>
      <Suspense fallback={<Loading />}>
      <Routes key={room.id}>
        <Route element={<Layout />}>
          <Route index element={<Home />} />
          <Route path="search" element={<Search />} />
          <Route path="new" element={<NewPost />} />
          <Route path="p/:id" element={<PostPage />} />
          <Route path="reels" element={<Reels />} />
          <Route path="reels/:id" element={<Reels />} />
          <Route path="new-reel" element={<NewReel />} />
          <Route path="notifications" element={<Notifications />} />
          <Route path="chats" element={<Chats />} />
          <Route path="chats/new" element={<NewChat />} />
          <Route path="chats/new-group" element={<NewGroup />} />
          <Route path="chats/:id" element={<ChatRoom />} />
          <Route path="chats/:id/info" element={<GroupInfo />} />
          <Route path="u/:username" element={<Profile />} />
          <Route path="u/:username/followers" element={<FollowList which="followers" />} />
          <Route path="u/:username/following" element={<FollowList which="following" />} />
          <Route path="events" element={<Events />} />
          <Route path="snaps" element={<Snaps />} />
          <Route path="games" element={<Games />} />
          <Route path="games/computer" element={<ComputerGame />} />
          <Route path="games/room/:id" element={<GameRoom />} />
          <Route path="games/t/:id" element={<TournamentPage />} />
          <Route path="games/:id" element={<GamePage />} />
          <Route path="settings" element={<EditProfile />} />
          <Route path="rooms" element={<Rooms />} />
          <Route path="room" element={<RoomSettings />} />
          {profile?.is_admin && <Route path="admin" element={<Admin />} />}
        </Route>
        {/* Stories are full screen, outside the normal layout. */}
        <Route path="stories/:userId" element={<StoryViewer />} />
        <Route path="snaps/new" element={<SnapCamera />} />
        <Route path="snaps/view/:userId" element={<SnapViewer />} />
        <Route path="chats/:id/call" element={<Call />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </CallProvider>
     </SnapsProvider>
     </NotificationsProvider>
    </ChatsProvider>
  );
}
