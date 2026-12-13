import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { openDm } from '../lib/chats';
import { useAuth } from '../lib/auth';
import MemberPicker from '../components/MemberPicker';

// Pick someone to message privately.
export default function NewChat() {
  const { profile } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');

  async function pick(p) {
    try {
      const id = await openDm(p.id);
      navigate(`/chats/${id}`, { replace: true });
    } catch (err) {
      setError(err.message);
    }
  }

  return (
    <div className="page narrow">
      <div className="page-head">
        <h2>New message</h2>
        <Link to="/chats/new-group" className="btn small">Create a group instead</Link>
      </div>
      {error && <p className="error">{error}</p>}
      <MemberPicker mode="single" exclude={[profile.id]} onPick={pick} />
    </div>
  );
}
