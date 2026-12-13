import { useSignedUrl } from '../lib/storage';

// Profile picture with a letter fallback. `ring` will be used for stories in Phase 3.
export default function Avatar({ profile, size = 40, ring = false }) {
  const url = useSignedUrl('avatars', profile?.avatar_path);
  const letter = (profile?.display_name || profile?.username || '?').charAt(0).toUpperCase();
  return (
    <span className={`avatar${ring ? ' avatar-ring' : ''}`} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span aria-hidden="true">{letter}</span>}
    </span>
  );
}
