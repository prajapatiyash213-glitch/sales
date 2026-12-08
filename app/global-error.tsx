'use client';

import { useEffect } from 'react';

export default function GlobalError({
  error,
  reset
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('Unhandled global error:', error);
  }, [error]);

  return (
    <html lang="en">
      <body style={{ margin: 0, fontFamily: 'Manrope, system-ui, sans-serif', background: '#F8FAFC', color: '#0F172A' }}>
        <div style={{ minHeight: '100vh', display: 'grid', placeItems: 'center', padding: 24 }}>
          <div style={{ maxWidth: 440, width: '100%', background: '#FFFFFF', border: '1px solid #E2E8F0', borderRadius: 14, padding: 28, textAlign: 'center', boxShadow: '0 8px 24px rgba(15,23,42,.06)' }}>
            <h2 style={{ margin: '0 0 8px', fontSize: 19 }}>Application Error</h2>
            <p style={{ margin: '0 0 20px', fontSize: 13.5, color: '#64748B', lineHeight: 1.5 }}>
              Unable to render this page right now. Click below to reload cleanly.
            </p>
            <button
              type="button"
              onClick={() => reset()}
              style={{
                background: '#FF6B00',
                color: '#FFFFFF',
                border: 'none',
                borderRadius: 8,
                padding: '10px 18px',
                fontWeight: 700,
                fontSize: 13.5,
                cursor: 'pointer'
              }}
            >
              Reload App
            </button>
          </div>
        </div>
      </body>
    </html>
  );
}
