import { lazy, Suspense } from 'react';
import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { ChatsProvider } from './lib/chats';
import { NotificationsProvider } from './lib/notifications';
import { CallProvider } from './lib/call';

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
    <ChatsProvider userId={profile.id}>
     <NotificationsProvider userId={profile.id}>
      <CallProvider>
      <Suspense fallback={<Loading />}>
      <Routes>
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
          <Route path="settings" element={<EditProfile />} />
          {profile?.is_admin && <Route path="admin" element={<Admin />} />}
        </Route>
        {/* Stories are full screen, outside the normal layout. */}
        <Route path="stories/:userId" element={<StoryViewer />} />
        <Route path="chats/:id/call" element={<Call />} />
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>
      </Suspense>
      </CallProvider>
     </NotificationsProvider>
    </ChatsProvider>
  );
}
