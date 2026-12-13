import { useEffect } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import { useCall } from '../lib/call';

// /chats/:id/call?video=1&start=1
// Starts (or re-opens) the call for this chat. The call itself lives in CallProvider (src/lib/call.jsx),
// which shows it full screen on this address and as a small floating window everywhere else.
export default function Call() {
  const { id } = useParams();
  const [params] = useSearchParams();
  const { openCall } = useCall();
  const video = params.get('video') === '1';
  const start = params.get('start') === '1';

  useEffect(() => { openCall(id, { video, start }); }, [id, video, start, openCall]);

  return null;
}
