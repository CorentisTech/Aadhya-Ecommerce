'use client';

import React from 'react';
import { usePathname } from 'next/navigation';
import { MessageCircle } from 'lucide-react';

export function WhatsAppButton() {
  const pathname = usePathname();
  if (pathname?.startsWith('/admin')) {
    return null;
  }

  const phoneNumber = '919284777145';
  const defaultMessage = encodeURIComponent('Hello AADHYA, I have an inquiry.');
  const whatsappUrl = `https://wa.me/${phoneNumber}?text=${defaultMessage}`;

  return (
    <a
      href={whatsappUrl}
      target="_blank"
      rel="noopener noreferrer"
      aria-label="Chat with us on WhatsApp"
      className="fixed bottom-20 md:bottom-8 right-5 md:right-8 z-[999] flex items-center gap-2 bg-[#25D366] text-white px-4 py-3 rounded-full shadow-lg hover:shadow-xl hover:scale-105 active:scale-95 transition-all duration-300 group"
    >
      <MessageCircle className="w-6 h-6 fill-current" />
      <span className="hidden md:inline font-medium text-sm tracking-wide">
        Chat with Us
      </span>
    </a>
  );
}
