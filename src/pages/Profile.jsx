import { useEffect, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { supabase } from '../lib/supabase';
import { useAuth } from '../lib/auth';
import { openDm } from '../lib/chats';
import { fetchFeed } from '../lib/posts';
import { fetchReels } from '../lib/reels';
import { GamesIcon, GridIcon, ReelsIcon } from '../components/Icons';
import GameHistory from '../components/GameHistory';
import { ProfileStatus } from '../components/StatusBar';
import GamePoints from '../components/GamePoints';
import { useActiveStories } from '../lib/stories';
import { useSignedUrl } from '../lib/storage';
import StoryRing from '../components/StoryRing';
import { followInfo, setFollowing } from '../lib/follows';

function ReelTile({ reel }) {
  const url = useSignedUrl('reels', reel.poster_path);
  return (
    <Link to={`/reels/${reel.id}`} className="grid-tile reel-tile" aria-label="Open reel">
      {url && <img src={url} alt="" loading="lazy" />}
      <span className="multi">▶ {Math.round(reel.duration_ms / 1000)}s</span>
    </Link>
  );
}

function GridTile({ post }) {
  const url = useSignedUrl('posts', post.image_paths[0]);
  return (
    <Link to={`/p/${post.id}`} className="grid-tile" aria-label="Open post">
      {url && <img src={url} alt="" loading="lazy" />}
      {post.image_paths.length > 1 && <span className="multi">⧉</span>}
    </Link>
  );
}

function formatBirthday(dateStr) {
  // Show day + month only (not the year) for privacy and readability.
  const d = new Date(`${dateStr}T00:00:00`);
  return d.toLocaleDateString(undefined, { day: 'numeric', month: 'long' });
}

export default function Profile() {
  const { username } = useParams();
  const { profile: me } = useAuth();
  const navigate = useNavigate();
  const [person, setPerson] = useState(undefined);
  const [details, setDetails] = useState(null);
  const [posts, setPosts] = useState(null);
  const [reels, setReels] = useState(null);
  const [tab, setTab] = useState('posts');
  const [follow, setFollow] = useState(null);
  const [followBusy, setFollowBusy] = useState(false);
  const stories = useActiveStories();

  useEffect(() => {
    let alive = true;
    setPerson(undefined);
    setDetails(null);
    setPosts(null);
    setReels(null);
    setFollow(null);
    (async () => {
      const { data } = await supabase.from('profiles').select('*').eq('username', username).maybeSingle();
      if (!alive) return;
      setPerson(data ?? null);
      if (data) {
        const [{ data: d }, feed] = await Promise.all([
          supabase.rpc('get_profile_details', { p_id: data.id }),
          fetchFeed({ author: data.id, limit: 60 }),
        ]);
        fetchReels({ author: data.id, limit: 60 }).then((r) => alive && setReels(r)).catch(() => alive && setReels([]));
        followInfo(data.id).then((f) => alive && setFollow(f)).catch(() => {});
        if (alive) {
          setDetails(d?.[0] ?? null);
          setPosts(feed);
        }
      }
    })();
    return () => {
      alive = false;
    };
  }, [username]);

  if (person === undefined) return <div className="page"><div className="spinner" /></div>;
  if (person === null) return <div className="page"><p className="muted center">No member called @{username}.</p></div>;

  const isMe = person.id === me.id;
  // Keep my own header fresh right after editing.
  const p = isMe ? me : person;

  return (
    <div className="page">
      <section className="profile-head">
        <StoryRing profile={p} story={stories?.find((s) => s.author_id === p.id)} size={96} own={isMe} />
        <div className="profile-info">
          <h2>{p.display_name || p.username}</h2>
          <p className="muted">@{p.username}{p.is_admin && <span className="badge">admin</span>}</p>
          <p className="small profile-counts">
            {posts && <span><strong>{posts.length}</strong> {posts.length === 1 ? 'post' : 'posts'}</span>}
            {follow && (
              <>
                <Link to={`/u/${p.username}/followers`}><strong>{follow.followers}</strong> {follow.followers === 1 ? 'follower' : 'followers'}</Link>
                <Link to={`/u/${p.username}/following`}><strong>{follow.following}</strong> following</Link>
              </>
            )}
          </p>
          {!isMe && follow?.follows_me && <p className="muted small">Follows you</p>}
        </div>
      </section>

      <ProfileStatus userId={person.id} />
      {p.bio && <p className="bio">{p.bio}</p>}

      {(details?.birthdate || details?.gender) && (
        <ul className="facts">
          {details.birthdate && <li>🎂 {formatBirthday(details.birthdate)}</li>}
          {details.gender && <li>{details.gender}</li>}
        </ul>
      )}

      <GamePoints userId={person.id} />

      <div className="row-buttons">
        {isMe ? (
          <>
            <Link className="btn" to="/settings">Edit profile</Link>
            {me.is_admin && <Link className="btn mobile-only" to="/admin">Admin</Link>}
          </>
        ) : (
          <>
          <button
            className={`btn${follow?.i_follow ? '' : ' primary'}`}
            disabled={!follow || followBusy}
            onClick={async () => {
              const next = !follow.i_follow;
              setFollowBusy(true);
              try {
                await setFollowing(me.id, person.id, next);
                setFollow({ ...follow, i_follow: next, followers: follow.followers + (next ? 1 : -1) });
              } catch (err) {
                alert(err.message);
              }
              setFollowBusy(false);
            }}
          >
            {follow?.i_follow ? 'Following' : follow?.follows_me ? 'Follow back' : 'Follow'}
          </button>
          <button
            className="btn"
            onClick={async () => {
              try {
                navigate(`/chats/${await openDm(person.id)}`);
              } catch (err) {
                alert(err.message);
              }
            }}
          >
            Message
          </button>
          <Link className="btn" to={`/snaps/new?to=${person.id}`}>Snap</Link>
          </>
        )}
      </div>

      <div className="profile-tabs" role="tablist">
        <button role="tab" aria-selected={tab === 'posts'} className={tab === 'posts' ? 'on' : ''} onClick={() => setTab('posts')}>
          <GridIcon /> Posts
        </button>
        <button role="tab" aria-selected={tab === 'reels'} className={tab === 'reels' ? 'on' : ''} onClick={() => setTab('reels')}>
          <ReelsIcon /> Reels
        </button>
        <button role="tab" aria-selected={tab === 'games'} className={tab === 'games' ? 'on' : ''} onClick={() => setTab('games')}>
          <GamesIcon /> Games
        </button>
      </div>

      {tab === 'games' ? (
        <GameHistory userId={person.id} />
      ) : tab === 'reels' ? (
        reels === null ? <div className="spinner" /> : reels.length === 0 ? (
          <div className="empty-grid muted">
            {isMe ? <>No reels yet. <Link to="/new-reel">Post your first reel</Link></> : 'No reels yet.'}
          </div>
        ) : (
          <div className="profile-grid reels-grid">
            {reels.map((r) => <ReelTile key={r.id} reel={r} />)}
          </div>
        )
      ) : posts === null ? (
        <div className="spinner" />
      ) : posts.length === 0 ? (
        <div className="empty-grid muted">
          {isMe ? <>No posts yet. <Link to="/new">Share your first photo</Link></> : 'No posts yet.'}
        </div>
      ) : (
        <div className="profile-grid">
          {posts.map((post) => <GridTile key={post.id} post={post} />)}
        </div>
      )}
    </div>
  );
}
