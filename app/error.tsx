'use client';

import { useEffect } from 'react';
import Link from 'next/link';

export default function RouteError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled route error:', error);
  }, [error]);

  return (
    <div style={{ minHeight: '70vh', display: 'grid', placeItems: 'center', padding: 24 }}>
      <div className="panel" style={{ maxWidth: 460, width: '100%', padding: 28, textAlign: 'center' }}>
        <div
          style={{
            width: 48,
            height: 48,
            borderRadius: 12,
            background: '#FEF2F2',
            color: '#DC2626',
            display: 'grid',
            placeItems: 'center',
            margin: '0 auto 14px',
            fontSize: 22,
            fontWeight: 800
          }}
        >
          !
        </div>
        <h2 style={{ margin: '0 0 8px', fontSize: 19, color: '#0F172A' }}>Something went wrong</h2>
        <p style={{ margin: '0 0 20px', fontSize: 13.5, color: '#64748B', lineHeight: 1.5 }}>
          An unexpected error occurred while rendering this view. Your saved data is safe.
        </p>
        <div style={{ display: 'flex', gap: 10, justifyContent: 'center', flexWrap: 'wrap' }}>
          <button type="button" className="btn btn-primary" onClick={() => reset()}>
            Try again
          </button>
          <Link href="/" className="btn">
            Back to Workspace
          </Link>
        </div>
      </div>
    </div>
  );
}
