'use client';
import { useRouter } from 'next/navigation';
import { messages } from '../lib/i18n.js';

function readCookie(name) {
  const m = document.cookie.split('; ').find((c) => c.startsWith(`${name}=`));
  return m ? m.slice(name.length + 1) : '';
}

export default function SignOutButton({ lang }) {
  const router = useRouter();
  async function signOut() {
    try {
      await fetch('/bff/auth/logout', {
        method: 'POST',
        headers: { 'x-csrf-token': readCookie('__Host-kpf_csrf') },
        credentials: 'same-origin',
      });
    } finally {
      router.replace('/login');
      router.refresh();
    }
  }
  return (
    <button type="button" onClick={signOut}>
      {messages[lang].signOut}
    </button>
  );
}
