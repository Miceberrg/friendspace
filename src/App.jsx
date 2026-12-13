import { Navigate, Route, Routes } from 'react-router-dom';
import { useAuth } from './lib/auth';
import { ChatsProvider } from './lib/chats';
import { NotificationsProvider } from './lib/notifications';
import Notifications from './pages/Notifications';
import Call from './pages/Call';
import Layout from './components/Layout';
import Login from './pages/Login';
import Signup from './pages/Signup';
import Home from './pages/Home';
import Search from './pages/Search';
import Profile from './pages/Profile';
import EditProfile from './pages/EditProfile';
import Admin from './pages/Admin';
import Chats from './pages/Chats';
import NewChat from './pages/NewChat';
import NewGroup from './pages/NewGroup';
import ChatRoom from './pages/ChatRoom';
import GroupInfo from './pages/GroupInfo';
import NewPost from './pages/NewPost';
import PostPage from './pages/PostPage';
import StoryViewer from './pages/StoryViewer';
import Reels from './pages/Reels';
import NewReel from './pages/NewReel';

export default function App() {
  const { session, profile, loading } = useAuth();

  if (session === undefined || (session && loading)) {
    return <div className="splash"><div className="spinner" aria-label="Loading" /></div>;
  }

  if (!session) {
    return (
      <Routes>
        <Route path="/login" element={<Login />} />
        <Route path="/join" element={<Signup />} />
        <Route path="*" element={<Navigate to="/login" replace />} />
      </Routes>
    );
  }

  return (
    <ChatsProvider userId={profile.id}>
     <NotificationsProvider userId={profile.id}>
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
     </NotificationsProvider>
    </ChatsProvider>
  );
}
