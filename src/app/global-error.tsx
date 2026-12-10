'use client';

import { useEffect } from 'react';
import { StatusLayout } from '@/components/ui/StatusLayout';
import './globals.css';

interface GlobalErrorProps {
  error: Error & { digest?: string };
  reset: () => void;
}

export default function GlobalError({ error, reset }: GlobalErrorProps) {
  useEffect(() => {
    console.error('Fatal application error:', error);
  }, [error]);

  const handleRecoverSession = () => {
    try {
      localStorage.removeItem('aadhya_user');
      localStorage.removeItem('aadhya_cart');
      localStorage.removeItem('aadhya_wishlist');
      localStorage.removeItem('aadhya_applied_offer');
      sessionStorage.clear();
    } catch {
      // ignore storage errors
    }
    try {
      reset();
    } catch {
      // ignore
    }
    if (typeof window !== 'undefined') {
      window.location.assign('/');
    }
  };

  return (
    <html lang="en">
      <body className="antialiased m-0 p-0 font-sans">
        <StatusLayout
          codePrefix="5"
          codeSuffix="0"
          title="System Crash Encountered"
          subtitle="A critical error occurred while rendering the page. Click below to recover the session."
          actionText="Recover Session"
          onActionClick={handleRecoverSession}
          actionIcon="refresh"
          mood="worried"
        />
      </body>
    </html>
  );
}
