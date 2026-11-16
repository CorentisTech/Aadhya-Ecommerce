'use client';

import React, { useState, useEffect } from 'react';
import OfflinePage from '@/app/offline/page';

export function OfflineGate() {
  const [isOffline, setIsOffline] = useState(false);

  useEffect(() => {
    // Initial check
    if (typeof navigator !== 'undefined' && !navigator.onLine) {
      setIsOffline(true);
    }

    const handleOffline = () => setIsOffline(true);
    const handleOnline = () => setIsOffline(false);

    window.addEventListener('offline', handleOffline);
    window.addEventListener('online', handleOnline);

    return () => {
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('online', handleOnline);
    };
  }, []);

  if (!isOffline) return null;

  return (
    <div className="fixed inset-0 z-[99999] bg-[#E8F1F5] flex flex-col items-center justify-center overflow-auto">
      <OfflinePage />
    </div>
  );
}
