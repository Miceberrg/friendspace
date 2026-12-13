import { Link } from 'react-router-dom';
import Avatar from './Avatar';

// Avatar with a colourful ring (unseen story), grey ring (all seen) or no ring.
// If the person has a story, tapping opens it.
// `own` = my own story: always shown colourful, like Instagram.
export default function StoryRing({ profile, story, size = 56, linkWhenNoStory, own = false }) {
  const ringClass = story ? (own || story.unseen > 0 ? 'story-ring unseen' : 'story-ring seen') : 'story-ring none';
  const inner = (
    <span className={ringClass}>
      <Avatar profile={profile} size={size} />
    </span>
  );
  if (story) return <Link to={`/stories/${profile.id}`} aria-label="Open story">{inner}</Link>;
  if (linkWhenNoStory) return <Link to={linkWhenNoStory}>{inner}</Link>;
  return inner;
}
