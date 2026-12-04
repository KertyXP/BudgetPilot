import type { VercelRequest, VercelResponse } from '@vercel/node';
import { getEnvConfig, setNoStoreHeaders } from './_utils';

export default function handler(req: VercelRequest, res: VercelResponse): void {
  setNoStoreHeaders(res);

  if (req.method !== 'GET') {
    res.status(405).json({ error: 'Method Not Allowed' });
    return;
  }

  const { clientId } = getEnvConfig();
  if (!clientId) {
    res.status(500).json({
      error: 'GOOGLE_CLIENT_ID_MISSING',
      message:
        'The GOOGLE_CLIENT_ID environment variable is not configured on the Vercel server.',
    });
    return;
  }

  res.status(200).json({ clientId });
}
