import { useSignedUrl } from '../lib/storage';

// Round picture with a letter fallback.
// Use `profile` for people, or `path` + `bucket` + `name` for other things (e.g. group pictures).
// `ring` will be used for stories in Phase 3.
export default function Avatar({ profile, path, bucket = 'avatars', name, src, size = 40, ring = false }) {
  const signed = useSignedUrl(bucket, src ? null : path ?? profile?.avatar_path);
  const url = src || signed;
  const letter = (name || profile?.display_name || profile?.username || '?').charAt(0).toUpperCase();
  return (
    <span className={`avatar${ring ? ' avatar-ring' : ''}`} style={{ width: size, height: size, fontSize: size * 0.42 }}>
      {url ? <img src={url} alt="" loading="lazy" /> : <span aria-hidden="true">{letter}</span>}
    </span>
  );
}

// Picture for a conversation row from my_conversations() / a conversation record.
export function ConvAvatar({ conv, size = 48 }) {
  if (conv.kind === 'everyone') return <Avatar src="/icon.svg" size={size} />;
  if (conv.kind === 'dm') {
    return (
      <Avatar
        size={size}
        profile={{ avatar_path: conv.other_avatar_path, display_name: conv.other_display_name, username: conv.other_username }}
      />
    );
  }
  return <Avatar size={size} bucket="chat-media" path={conv.avatar_path} name={conv.name} />;
}
