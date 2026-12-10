import { CircleX } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router';
import { Button } from '../../components/ui/button.jsx';
import { EmptyState, LoadingState } from '../../components/ui/states.jsx';
import { apiRequest } from '../../lib/api-client.js';
import { useSession } from '../session/session-context.js';

/**
 * Landing page for "Open Forward dashboard" in the PC Agent. Exchanges the one-time
 * ticket for a browser credential bound to that PC, then removes the ticket from the URL.
 */
export function LinkPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { savePairing } = useSession();
  const [error, setError] = useState(null);
  const started = useRef(false);
  const ticket = params.get('ticket');

  useEffect(() => {
    if (started.current) return;
    started.current = true;
    window.history.replaceState(null, '', '/link');
    if (!ticket) {
      Promise.resolve().then(() => setError('This sign-in link is missing its ticket.'));
      return;
    }
    apiRequest('/auth/browser-session', { method: 'POST', body: { ticket } })
      .then(({ data }) => {
        savePairing({ deviceId: data.device.id, deviceToken: data.deviceToken });
        navigate('/', { replace: true });
      })
      .catch((err) => setError(err.message));
  }, [ticket, savePairing, navigate]);

  if (error) {
    return (
      <EmptyState
        icon={CircleX}
        title="Couldn’t sign in this browser"
        description={error}
        action={
          <Button variant="secondary" onClick={() => navigate('/', { replace: true })}>
            Go to dashboard
          </Button>
        }
      />
    );
  }
  return <LoadingState label="Signing this browser in as your PC…" />;
}
